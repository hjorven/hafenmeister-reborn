import * as THREE from 'three';
import { getVisualTier, STAGE1_BUILDINGS } from '../data/buildings';
import { NORDHAFEN_SLOT_MAP, NORDHAFEN_STAGE1_SLOTS } from '../data/nordhafen';
import type {
  BuildingInstance,
  GameState,
  ThroughputLink,
} from '../types/state';
import type {
  WorldBridgeHandle,
  WorldPerfStats,
  WorldPickPayload,
} from '../types/world-bridge';
import {
  BuildingFactory,
  SynergyArcOverlay,
  type BuiltStructure,
} from './BuildingFactory';
import { CameraController } from './CameraController';
import { DioramaEnvironment } from './DioramaEnvironment';
import { disposeSharedBatcherAssets, getContactShadowTexture } from './GeometryBatcher';
import { createOceanSurface, type OceanSurfaceHandle } from './OceanShader';
import { QualityGovernor } from './QualityGovernor';
import { TrafficRenderer } from './TrafficRenderer';

export interface WorldEngineOptions {
  /** Container div (canvas will be appended) or an existing HTMLCanvasElement */
  container: HTMLElement;
  /** Imperative getter returning latest simulation GameState */
  getState: () => GameState;
  /** Imperative store subscription returning an unsubscribe function */
  subscribe: (listener: (state: GameState) => void) => () => void;
  /** Callback emitted when the player taps/clicks a building, empty slot, vessel, or water */
  onPick: (payload: WorldPickPayload) => void;
  /** Optional callback emitted when pointer hovers over a slot (e.g. during placement mode) */
  onHoverSlot?: (slotId: string | null) => void;
  /** Optional callback receiving current diurnal nightFactor (0..1) for audio mood syncing */
  onNightFactorChange?: (nightFactor: number) => void;
}

interface MountedBuilding {
  id: string;
  defId: string;
  slotId: string;
  level: number;
  tier: 1 | 2 | 3;
  enabled: boolean;
  built: BuiltStructure;
  popTimer: number; // 0..0.38s spring scale-pop animation
  pickMeshes: THREE.Mesh[];
  colliderGeom: THREE.BufferGeometry;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * High-craft 60-FPS Architectural Diorama 3D Engine for Nordhafen Stage 1.
 * Decoupled from React & simulation internals; implements WorldBridgeHandle.
 */
export class WorldEngine implements WorldBridgeHandle {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ownsCanvas: boolean;
  private readonly getState: () => GameState;
  private readonly onPick: (payload: WorldPickPayload) => void;
  private readonly onHoverSlot?: (slotId: string | null) => void;
  private readonly onNightFactorChange?: (nightFactor: number) => void;
  private readonly unsubscribeStore: () => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly quality: QualityGovernor;
  private readonly ocean: OceanSurfaceHandle;
  private readonly environment: DioramaEnvironment;
  private readonly cameraController: CameraController;
  private readonly buildingFactory: BuildingFactory;
  private readonly traffic: TrafficRenderer;
  private readonly synergyOverlay: SynergyArcOverlay;

  // Mounted Stage 1 buildings
  private readonly buildingsRoot = new THREE.Group();
  private readonly mountedBuildings = new Map<string, MountedBuilding>();
  private readonly buildingsBySlot = new Map<string, BuildingInstance>();
  private readonly buildingPickMeshes: THREE.Mesh[] = [];
  private readonly buildingColliderMaterial: THREE.MeshBasicMaterial;

  // Shared instanced contact shadows for land buildings (1 draw call)
  private readonly buildingShadowsMesh: THREE.InstancedMesh;
  private readonly buildingShadowGeom: THREE.PlaneGeometry;
  private readonly buildingShadowMat: THREE.MeshBasicMaterial;

  // Placement ghost preview
  private readonly ghostFallbackGeom: THREE.BufferGeometry;
  private readonly ghostMesh: THREE.Mesh;
  private placementDefId: string | null = null;
  private hoveredSlotId: string | null = null;
  private forcedHoverSlotId: string | null = null;

  // Selection floating cobalt ring
  private readonly selectionRing: THREE.Mesh;
  private readonly selectionRingGeom: THREE.RingGeometry;
  private readonly selectionRingMat: THREE.MeshBasicMaterial;
  private selectedKind: WorldPickPayload['kind'] = 'none';
  private selectedId: string | null = null;

  // 3D Tutorial Spotlight Ring (golden pulsing ring guiding player taps)
  private readonly tutorialRing: THREE.Mesh;
  private readonly tutorialRingGeom: THREE.RingGeometry;
  private readonly tutorialRingMat: THREE.MeshBasicMaterial;
  private tutorialKind: WorldPickPayload['kind'] = 'none';
  private tutorialId: string | null = null;

  // State & monotonic 60-FPS render clock tracking
  private latestState: GameState;
  private lastObservedSimClockSec: number;
  private secSinceSimTick = 0;
  private renderClockSec: number;
  private elapsedSec = 0;
  private lastRafMs = 0;
  private rafId: number | null = null;
  private isPausedHidden = false;
  private disposed = false;
  private lastReportedNight = -1;

  // Resize observer
  private readonly resizeObserver: ResizeObserver | null = null;

  // Pre-allocated scratch buffers (ZERO per-frame heap allocations!)
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _vecA = new THREE.Vector3();
  private readonly _vecB = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _synergyOrigin = new THREE.Vector3();
  private readonly _synergyTargets: THREE.Vector3[] = Array.from(
    { length: 6 },
    () => new THREE.Vector3(),
  );

  constructor(options: WorldEngineOptions) {
    this.container = options.container;
    this.getState = options.getState;
    this.onPick = options.onPick;
    this.onHoverSlot = options.onHoverSlot;
    this.onNightFactorChange = options.onNightFactorChange;

    if (this.container instanceof HTMLCanvasElement) {
      this.canvas = this.container;
      this.ownsCanvas = false;
    } else {
      this.canvas = document.createElement('canvas');
      this.canvas.style.display = 'block';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.container.appendChild(this.canvas);
      this.ownsCanvas = true;
    }

    this.latestState = this.getState();
    this.lastObservedSimClockSec = this.latestState.simClockSec;
    this.renderClockSec = this.latestState.simClockSec;

    // 1. WebGLRenderer (Zero post-processing, crisp AA, ACES Filmic tone mapping)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 2. Adaptive Quality Governor (iPad-safe DPR <= 1.5 default)
    this.quality = new QualityGovernor(this.latestState.settings.quality, {
      onQualityChanged: (_tier, dpr, shadowsEnabled) => {
        this.applyRendererQuality(dpr, shadowsEnabled);
      },
    });

    const initW = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const initH = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    this.renderer.setSize(initW, initH, false);

    // 3. Scene & Core World Systems
    this.scene = new THREE.Scene();
    this.ocean = createOceanSurface();
    this.scene.add(this.ocean.mesh);

    this.environment = new DioramaEnvironment(this.scene, this.ocean);
    this.applyRendererQuality(this.quality.getDpr(), this.quality.areShadowsEnabled());

    this.cameraController = new CameraController({
      domElement: this.canvas,
      aspect: initW / initH,
      onTap: (cx, cy) => this.handleTap(cx, cy),
      onPointerMove: (cx, cy) => this.handleHover(cx, cy),
    });
    this.cameraController.setReducedMotion(this.latestState.settings.reducedMotion);

    this.buildingFactory = new BuildingFactory();
    this.buildingsRoot.name = 'nordhafen_buildings';
    this.scene.add(this.buildingsRoot);

    // Invisible zero-draw-call picking collider material on layer 1 (never rendered by camera on layer 0, always hit by raycaster!)
    this.buildingColliderMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    this._raycaster.layers.enable(1);

    // Instanced land building contact shadows (1 DC)
    this.buildingShadowGeom = new THREE.PlaneGeometry(1, 1);
    this.buildingShadowGeom.rotateX(-Math.PI * 0.5);
    this.buildingShadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    this.buildingShadowsMesh = new THREE.InstancedMesh(
      this.buildingShadowGeom,
      this.buildingShadowMat,
      NORDHAFEN_STAGE1_SLOTS.length,
    );
    this.buildingShadowsMesh.name = 'building_contact_shadows';
    this.buildingShadowsMesh.count = 0;
    this.buildingShadowsMesh.frustumCulled = false;
    this.scene.add(this.buildingShadowsMesh);

    // Traffic renderer (vessels, wakes, delivery vans, seagulls)
    this.traffic = new TrafficRenderer(this.scene);

    // Synergy arcs
    this.synergyOverlay = new SynergyArcOverlay();
    this.scene.add(this.synergyOverlay.group);

    // Placement ghost mesh (hidden until placement mode is active)
    this.ghostFallbackGeom = new THREE.BufferGeometry();
    this.ghostMesh = new THREE.Mesh(
      this.ghostFallbackGeom,
      this.buildingFactory.ghostValidMaterial,
    );
    this.ghostMesh.visible = false;
    this.ghostMesh.renderOrder = 3;
    this.scene.add(this.ghostMesh);

    // Floating Cobalt Selection Ring
    this.selectionRingGeom = new THREE.RingGeometry(0.84, 1.0, 32);
    this.selectionRingGeom.rotateX(-Math.PI * 0.5);
    this.selectionRingMat = new THREE.MeshBasicMaterial({
      color: 0x2ca8f0,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(this.selectionRingGeom, this.selectionRingMat);
    this.selectionRing.visible = false;
    this.selectionRing.renderOrder = 4;
    this.scene.add(this.selectionRing);

    // 3D Tutorial Spotlight Ring (bright golden pulsing beacon around tutorial targets)
    this.tutorialRingGeom = new THREE.RingGeometry(0.76, 1.0, 32);
    this.tutorialRingGeom.rotateX(-Math.PI * 0.5);
    this.tutorialRingMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.tutorialRing = new THREE.Mesh(this.tutorialRingGeom, this.tutorialRingMat);
    this.tutorialRing.visible = false;
    this.tutorialRing.renderOrder = 4;
    this.scene.add(this.tutorialRing);

    // Initial declarative sync from store
    this.syncFromState(this.latestState, true);

    // Imperative store subscription (zero React dependency!)
    this.unsubscribeStore = options.subscribe((nextState) => {
      this.latestState = nextState;
      this.syncFromState(nextState, false);
    });

    // ResizeObserver & page visibility pause
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Start 60-FPS animation loop
    this.lastRafMs = performance.now();
    this.rafId = requestAnimationFrame(this.animate);
  }

  private applyRendererQuality(dpr: number, shadowsEnabled: boolean): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = shadowsEnabled;
    this.environment.configureShadows(shadowsEnabled, this.quality.getShadowMapSize());
    if (shadowsEnabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 1);
    this.renderer.setSize(width, height, false);
    this.cameraController.setAspect(width / height);
  };

  private handleVisibilityChange = (): void => {
    this.isPausedHidden = document.hidden;
    if (!this.isPausedHidden) {
      this.lastRafMs = performance.now();
    }
  };

  // ---------------------------------------------------------------------------
  // Declarative Reconciliation from GameState
  // ---------------------------------------------------------------------------
  private syncFromState(state: GameState, initial: boolean): void {
    this.quality.setPreset(state.settings.quality);
    this.cameraController.setReducedMotion(state.settings.reducedMotion);

    // Track discrete simulation ticks cleanly without reversing renderClockSec
    if (initial || Math.abs(state.simClockSec - this.renderClockSec) > 3.0) {
      this.lastObservedSimClockSec = state.simClockSec;
      this.secSinceSimTick = 0;
      this.renderClockSec = state.simClockSec;
    } else if (state.simClockSec !== this.lastObservedSimClockSec) {
      this.lastObservedSimClockSec = state.simClockSec;
      this.secSinceSimTick = 0;
    }

    const port = state.ports.nordhafen;
    const buildings = port.buildings;

    this.buildingsBySlot.clear();
    const seenIds = new Set<string>();

    for (const id of Object.keys(buildings)) {
      const bld = buildings[id];
      if (!bld) continue;
      seenIds.add(id);
      this.buildingsBySlot.set(bld.slotId, bld);

      const slot = NORDHAFEN_SLOT_MAP[bld.slotId];
      if (!slot) continue;

      const existing = this.mountedBuildings.get(id);
      const nextTier = getVisualTier(bld.level);

      if (!existing) {
        this.mountBuilding(bld, slot.position, slot.rotationY, !initial);
      } else if (existing.tier !== nextTier || existing.defId !== bld.defId) {
        // Tier visual evolution (Lv 10 / Lv 25): swap seamlessly + elastic scale-pop!
        this.unmountBuilding(id);
        this.mountBuilding(bld, slot.position, slot.rotationY, true);
      } else {
        // Trigger subtle upgrade pop on any level increase
        if (bld.level > existing.level) {
          existing.popTimer = 0.001;
        }
        existing.level = bld.level;
        if (existing.enabled !== bld.enabled) {
          existing.enabled = bld.enabled;
          existing.built.opaqueMesh.material = bld.enabled
            ? this.buildingFactory.matteMaterial
            : this.buildingFactory.disabledMaterial;
        }
      }
    }

    // Remove demolished buildings
    for (const id of Array.from(this.mountedBuildings.keys())) {
      if (!seenIds.has(id)) {
        this.unmountBuilding(id);
      }
    }

    this.rebuildBuildingContactShadows();
    this.refreshSynergyArcs();
  }

  private mountBuilding(
    bld: BuildingInstance,
    position: [number, number, number],
    rotationY: number,
    animatePop: boolean,
  ): void {
    const built = this.buildingFactory.createBuilding(bld.defId, bld.level);
    built.group.position.set(position[0], position[1], position[2]);
    built.group.rotation.y = rotationY;
    built.opaqueMesh.material = bld.enabled
      ? this.buildingFactory.matteMaterial
      : this.buildingFactory.disabledMaterial;

    // Generous invisible picking collider box covering full slot footprint & >=8m height
    // so clicking roofs, facades, or pier finger gaps NEVER misses!
    const slot = NORDHAFEN_SLOT_MAP[bld.slotId];
    const footW = slot ? slot.footprint[0] : 12;
    const footD = slot ? slot.footprint[1] : 12;
    const bbox = built.opaqueMesh.geometry.boundingBox;
    const colliderH = Math.max(8.5, bbox ? bbox.max.y + 1.2 : 8.5);
    const colliderGeom = new THREE.BoxGeometry(footW, colliderH, footD);
    const colliderMesh = new THREE.Mesh(colliderGeom, this.buildingColliderMaterial);
    colliderMesh.name = `building_collider_${bld.id}`;
    colliderMesh.layers.set(1);
    colliderMesh.position.set(0, colliderH * 0.5, 0);
    colliderMesh.userData = { pickKind: 'building', pickId: bld.id };
    built.group.add(colliderMesh);

    // Tag EVERY child mesh in the building group for rock-solid picking
    const pickMeshes: THREE.Mesh[] = [];
    built.group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.userData = { pickKind: 'building', pickId: bld.id };
        pickMeshes.push(child);
      }
    });

    for (const m of pickMeshes) {
      this.buildingPickMeshes.push(m);
    }

    this.buildingsRoot.add(built.group);

    this.mountedBuildings.set(bld.id, {
      id: bld.id,
      defId: bld.defId,
      slotId: bld.slotId,
      level: bld.level,
      tier: built.tier,
      enabled: bld.enabled,
      built,
      popTimer: animatePop ? 0.001 : 0,
      pickMeshes,
      colliderGeom,
    });
  }

  private unmountBuilding(id: string): void {
    const entry = this.mountedBuildings.get(id);
    if (!entry) return;
    this.buildingsRoot.remove(entry.built.group);
    for (const m of entry.pickMeshes) {
      const idx = this.buildingPickMeshes.indexOf(m);
      if (idx >= 0) this.buildingPickMeshes.splice(idx, 1);
    }
    entry.colliderGeom.dispose();
    entry.built.dispose();
    this.mountedBuildings.delete(id);
  }

  private rebuildBuildingContactShadows(): void {
    let count = 0;
    for (const entry of this.mountedBuildings.values()) {
      const slot = NORDHAFEN_SLOT_MAP[entry.slotId];
      if (!slot) continue;
      // Only cast land contact shadows on LAND_YARD & CORRIDOR buildings
      if (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN') continue;
      this._vecA.set(slot.position[0], slot.position[1] + 0.09, slot.position[2]);
      this._quat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, slot.rotationY);
      this._scale.set(slot.footprint[0] * 1.05, 1, slot.footprint[1] * 1.05);
      this._mat4.compose(this._vecA, this._quat, this._scale);
      this.buildingShadowsMesh.setMatrixAt(count, this._mat4);
      count++;
    }
    this.buildingShadowsMesh.count = count;
    if (count > 0) this.buildingShadowsMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Raycasting Picking & Hover
  // ---------------------------------------------------------------------------
  private setRayFromClient(clientX: number, clientY: number): boolean {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this._raycaster.setFromCamera(this._ndc, this.cameraController.camera);
    return true;
  }

  private handleTap(clientX: number, clientY: number): void {
    if (!this.setRayFromClient(clientX, clientY)) return;

    // 1. In placement mode, prioritize empty build slots for frictionless building
    if (this.placementDefId) {
      const slotHits = this._raycaster.intersectObjects(this.environment.slotPickMeshes, false);
      const firstSlot = slotHits[0];
      if (firstSlot) {
        const slotId = firstSlot.object.userData.pickId as string | undefined;
        if (slotId && !this.buildingsBySlot.has(slotId)) {
          this.onPick({ kind: 'slot', id: slotId });
          return;
        }
      }
    }

    // 2. Check vessels first so docked ships inside piers are effortlessly tappable
    const vesselHits = this._raycaster.intersectObjects(this.traffic.getPickableMeshes(), false);
    const firstVessel = vesselHits[0];
    if (firstVessel) {
      const vesselId = firstVessel.object.userData.pickId as string | undefined;
      if (vesselId) {
        this.onPick({ kind: 'vessel', id: vesselId });
        return;
      }
    }

    // 3. Check built buildings
    const bldHits = this._raycaster.intersectObjects(this.buildingPickMeshes, false);
    const firstBld = bldHits[0];
    if (firstBld) {
      const bldId = firstBld.object.userData.pickId as string | undefined;
      if (bldId) {
        this.onPick({ kind: 'building', id: bldId });
        return;
      }
    }

    // 4. Check build slots (if occupied, resolve to its building; else empty slot)
    const slotHits = this._raycaster.intersectObjects(this.environment.slotPickMeshes, false);
    const firstSlot = slotHits[0];
    if (firstSlot) {
      const slotId = firstSlot.object.userData.pickId as string | undefined;
      if (slotId) {
        const bld = this.buildingsBySlot.get(slotId);
        if (bld) {
          this.onPick({ kind: 'building', id: bld.id });
        } else {
          this.onPick({ kind: 'slot', id: slotId });
        }
        return;
      }
    }

    // 5. Clicked open water / hillside -> deselect
    this.onPick({ kind: 'none', id: null });
  }

  private handleHover(clientX: number, clientY: number): void {
    if (!this.placementDefId && !this.onHoverSlot) {
      if (this.hoveredSlotId !== null) {
        this.hoveredSlotId = null;
        this.updatePlacementGhost();
      }
      return;
    }

    if (!this.setRayFromClient(clientX, clientY)) return;
    const slotHits = this._raycaster.intersectObjects(this.environment.slotPickMeshes, false);
    const hitId = (slotHits[0]?.object.userData.pickId as string | undefined) ?? null;

    if (hitId !== this.hoveredSlotId) {
      this.hoveredSlotId = hitId;
      this.onHoverSlot?.(hitId);
      this.updatePlacementGhost();
      this.refreshSynergyArcs();
    }
  }

  private getActiveHoverSlotId(): string | null {
    return this.forcedHoverSlotId ?? this.hoveredSlotId;
  }

  private updatePlacementGhost(): void {
    const defId = this.placementDefId;
    const slotId = this.getActiveHoverSlotId();
    if (!defId || !slotId) {
      this.ghostMesh.visible = false;
      return;
    }

    const def = STAGE1_BUILDINGS[defId];
    const slot = NORDHAFEN_SLOT_MAP[slotId];
    if (!def || !slot) {
      this.ghostMesh.visible = false;
      return;
    }

    const occupied = this.buildingsBySlot.has(slot.id);
    const compatible = !occupied && def.zone === slot.zone;

    let hasSynergy = false;
    if (compatible) {
      for (const adjId of slot.adjacentSlots) {
        const adjBld = this.buildingsBySlot.get(adjId);
        if (!adjBld) continue;
        const adjDef = STAGE1_BUILDINGS[adjBld.defId];
        if (
          def.synergyTargets.includes(adjBld.defId) ||
          (adjDef && adjDef.synergyTargets.includes(def.id))
        ) {
          hasSynergy = true;
          break;
        }
      }
    }

    const ghostGeom = this.buildingFactory.getGhostGeometry(defId);
    if (this.ghostMesh.geometry !== ghostGeom) {
      this.ghostMesh.geometry = ghostGeom;
    }

    this.ghostMesh.material = !compatible
      ? this.buildingFactory.ghostInvalidMaterial
      : hasSynergy
        ? this.buildingFactory.ghostSynergyMaterial
        : this.buildingFactory.ghostValidMaterial;
    this.ghostMesh.position.set(slot.position[0], slot.position[1] + 0.08, slot.position[2]);
    this.ghostMesh.rotation.y = slot.rotationY;
    this.ghostMesh.visible = true;
  }

  private refreshSynergyArcs(): void {
    let targetCount = 0;

    // Case A: Placement mode ghost hovered over a valid compatible slot -> Gold/Teal preview arcs
    const activeSlotId = this.getActiveHoverSlotId();
    if (this.placementDefId && activeSlotId) {
      const def = STAGE1_BUILDINGS[this.placementDefId];
      const slot = NORDHAFEN_SLOT_MAP[activeSlotId];
      if (def && slot && !this.buildingsBySlot.has(slot.id) && def.zone === slot.zone) {
        this._synergyOrigin.set(slot.position[0], slot.position[1] + 2.8, slot.position[2]);
        for (const adjId of slot.adjacentSlots) {
          const adjBld = this.buildingsBySlot.get(adjId);
          const adjSlot = NORDHAFEN_SLOT_MAP[adjId];
          if (!adjBld || !adjSlot) continue;
          const adjDef = STAGE1_BUILDINGS[adjBld.defId];
          if (
            def.synergyTargets.includes(adjBld.defId) ||
            (adjDef && adjDef.synergyTargets.includes(def.id))
          ) {
            const vec = this._synergyTargets[targetCount];
            if (vec) {
              vec.set(adjSlot.position[0], adjSlot.position[1] + 2.8, adjSlot.position[2]);
              targetCount++;
            }
          }
        }
        if (targetCount > 0) {
          this.synergyOverlay.setArcs(
            this._synergyOrigin,
            this._synergyTargets.slice(0, targetCount),
            0xf2b705,
          );
          return;
        }
      }
    }

    // Case B: Selected building -> glowing teal arcs to its active synergy partners
    if (this.selectedKind === 'building' && this.selectedId) {
      const port = this.latestState.ports.nordhafen;
      const bld = port.buildings[this.selectedId];
      const slot = bld ? NORDHAFEN_SLOT_MAP[bld.slotId] : undefined;
      if (bld && slot && bld.synergyPartners.length > 0) {
        this._synergyOrigin.set(slot.position[0], slot.position[1] + 3.0, slot.position[2]);
        for (const partnerId of bld.synergyPartners) {
          const partner = port.buildings[partnerId];
          const pSlot = partner ? NORDHAFEN_SLOT_MAP[partner.slotId] : undefined;
          if (!pSlot) continue;
          const vec = this._synergyTargets[targetCount];
          if (vec) {
            vec.set(pSlot.position[0], pSlot.position[1] + 3.0, pSlot.position[2]);
            targetCount++;
          }
        }
        if (targetCount > 0) {
          this.synergyOverlay.setArcs(
            this._synergyOrigin,
            this._synergyTargets.slice(0, targetCount),
            0x38d9c0,
          );
          return;
        }
      }
    }

    this.synergyOverlay.setArcs(null, []);
  }

  // ---------------------------------------------------------------------------
  // WorldBridgeHandle Implementation
  // ---------------------------------------------------------------------------
  public focusSlot(slotId: string): void {
    const slot = NORDHAFEN_SLOT_MAP[slotId];
    if (!slot) return;
    this.cameraController.focusPoint(slot.position[0], slot.position[1] + 1.5, slot.position[2], 50);
  }

  public focusVessel(vesselId: string): void {
    this.cameraController.followTarget(() => {
      return this.traffic.getVesselWorldPosition(vesselId, this._vecB);
    }, 42);
  }

  public focusBottleneck(link: ThroughputLink): void {
    const port = this.latestState.ports.nordhafen;
    // Prefer an existing building contributing to this bottleneck link
    for (const bld of Object.values(port.buildings)) {
      const def = STAGE1_BUILDINGS[bld.defId];
      if (def && def.link === link) {
        this.focusSlot(bld.slotId);
        return;
      }
    }
    // Fallback to representative Nordhafen zone slot for that link
    const fallbackSlotByLink: Record<ThroughputLink, string> = {
      approach: 'basin_approach',
      quay: 'berth_2',
      yard: 'yard_bistro',
      hinterland: 'corridor_gate',
    };
    this.focusSlot(fallbackSlotByLink[link]);
  }

  public resetCamera(): void {
    this.cameraController.reset();
  }

  public setPlacementGhost(defId: string | null, hoveredSlotId?: string | null): void {
    this.placementDefId = defId;
    if (hoveredSlotId !== undefined) {
      this.forcedHoverSlotId = hoveredSlotId;
    } else if (defId === null) {
      this.forcedHoverSlotId = null;
    }
    this.updatePlacementGhost();
    this.refreshSynergyArcs();
  }

  public setSelectedEntity(kind: WorldPickPayload['kind'], id: string | null): void {
    this.selectedKind = kind;
    this.selectedId = id;
    this.refreshSynergyArcs();
  }

  public setTutorialHighlight(kind: WorldPickPayload['kind'], id: string | null): void {
    this.tutorialKind = kind;
    this.tutorialId = id;
  }

  public getPerfStats(): WorldPerfStats {
    return this.quality.getPerfStats(this.renderer);
  }

  // ---------------------------------------------------------------------------
  // 60-FPS Render Loop (Zero per-frame GC allocations!)
  // ---------------------------------------------------------------------------
  private animate = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    if (this.isPausedHidden) {
      this.lastRafMs = nowMs;
      return;
    }

    const rawDt = Math.max(0.001, (nowMs - this.lastRafMs) * 0.001);
    this.lastRafMs = nowMs;
    const dt = Math.min(0.05, rawDt);
    this.elapsedSec += dt;

    // 1. Quality governor rolling FPS & DPR adjustment
    this.quality.recordFrame(rawDt);

    const state = this.latestState;
    const port = state.ports.nordhafen;
    const reducedMotion = state.settings.reducedMotion;

    // Monotonic 60-FPS sub-tick interpolation (NEVER reverses between discrete 1s sim ticks!)
    if (state.simClockSec !== this.lastObservedSimClockSec) {
      this.lastObservedSimClockSec = state.simClockSec;
      this.secSinceSimTick = 0;
    }
    if (state.speed > 0) {
      const subTickCap = Math.max(1.05, state.speed * 1.05);
      this.secSinceSimTick = Math.min(subTickCap, this.secSinceSimTick + dt * state.speed);
      const targetRenderClock = this.lastObservedSimClockSec + this.secSinceSimTick;
      const snapThreshold = Math.max(3.0, state.speed * 1.5);
      if (Math.abs(targetRenderClock - this.renderClockSec) > snapThreshold) {
        this.renderClockSec = targetRenderClock;
      } else {
        this.renderClockSec = Math.max(this.renderClockSec, targetRenderClock);
      }
    } else {
      this.renderClockSec = state.simClockSec;
    }

    // 2. Diurnal lighting & ocean shader uniforms
    const nightFactor = this.environment.updateDiurnal(
      state.dayTimeSec,
      state.settings.theme,
      this.elapsedSec,
    );
    this.ocean.update(this.elapsedSec);
    this.buildingFactory.setNightFactor(nightFactor);
    this.traffic.setNightFactor(nightFactor);

    if (this.onNightFactorChange && Math.abs(nightFactor - this.lastReportedNight) > 0.025) {
      this.lastReportedNight = nightFactor;
      this.onNightFactorChange(nightFactor);
    }

    // 3. Interactive build slot pads
    this.environment.updateSlotPads(
      this.buildingsBySlot,
      this.placementDefId,
      this.getActiveHoverSlotId(),
      this.selectedKind === 'slot' ? this.selectedId : null,
      this.elapsedSec,
    );

    // 4. Building animations (upgrade scale-pop, rotating radar, swinging crane)
    for (const entry of this.mountedBuildings.values()) {
      // Smooth elastic scale-pop animation on build/upgrade
      if (entry.popTimer > 0) {
        entry.popTimer += dt;
        const dur = reducedMotion ? 0.14 : 0.38;
        const t = clamp(entry.popTimer / dur, 0, 1);
        const s =
          t < 1
            ? 0.85 + Math.sin(t * Math.PI) * 0.22 + t * 0.15
            : 1.0;
        entry.built.group.scale.set(s, s, s);
        if (t >= 1) {
          entry.popTimer = 0;
          entry.built.group.scale.set(1, 1, 1);
        }
      }

      // Subtle animated architectural sub-parts
      if (entry.built.animatedPart && entry.enabled) {
        const motionFactor = reducedMotion ? 0.25 : 1.0;
        if (entry.built.animatedKind === 'radar') {
          entry.built.animatedPart.rotation.y = this.elapsedSec * 1.45 * motionFactor;
        } else if (entry.built.animatedKind === 'crane') {
          entry.built.animatedPart.rotation.y =
            Math.sin(this.elapsedSec * 0.55 * motionFactor) * 0.72;
        } else if (entry.built.animatedKind === 'beacon') {
          entry.built.animatedPart.rotation.y = this.elapsedSec * 1.15 * motionFactor;
        }
      }
    }

    // 5. Synergy arc pulse dots
    this.synergyOverlay.update(this.elapsedSec);

    // 6. Vessels, wakes, coastal delivery vans & seagulls
    this.traffic.update(
      port.vessels,
      port.rates,
      this.renderClockSec,
      this.elapsedSec,
      dt,
      nightFactor,
      reducedMotion,
    );

    // 7. Floating Cobalt Selection Ring & Golden Tutorial Spotlight Ring
    this.updateSelectionRing();
    this.updateTutorialRing(reducedMotion);

    // 8. Camera inertia & transitions
    this.cameraController.update(dt);

    // 9. Single forward WebGL render pass (zero post-processing!)
    this.renderer.render(this.scene, this.cameraController.camera);
  };

  private updateSelectionRing(): void {
    const pulse = 1.0 + 0.045 * Math.sin(this.elapsedSec * 4.0);
    if (this.selectedKind === 'building' && this.selectedId) {
      const entry = this.mountedBuildings.get(this.selectedId);
      const slot = entry ? NORDHAFEN_SLOT_MAP[entry.slotId] : undefined;
      if (slot) {
        const radius = Math.max(slot.footprint[0], slot.footprint[1]) * 0.58 * pulse;
        const y = slot.position[1] + (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN' ? 0.32 : 0.24);
        this.selectionRing.position.set(slot.position[0], y, slot.position[2]);
        this.selectionRing.scale.set(radius, 1, radius);
        this.selectionRing.visible = true;
        return;
      }
    } else if (this.selectedKind === 'slot' && this.selectedId) {
      const slot = NORDHAFEN_SLOT_MAP[this.selectedId];
      if (slot) {
        const radius = Math.max(slot.footprint[0], slot.footprint[1]) * 0.56 * pulse;
        const y = slot.position[1] + (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN' ? 0.32 : 0.24);
        this.selectionRing.position.set(slot.position[0], y, slot.position[2]);
        this.selectionRing.scale.set(radius, 1, radius);
        this.selectionRing.visible = true;
        return;
      }
    } else if (this.selectedKind === 'vessel' && this.selectedId) {
      const pos = this.traffic.getVesselWorldPosition(this.selectedId, this._vecA);
      if (pos) {
        const radius = 5.4 * pulse;
        this.selectionRing.position.set(pos.x, 0.25, pos.z);
        this.selectionRing.scale.set(radius, 1, radius);
        this.selectionRing.visible = true;
        return;
      }
    }
    this.selectionRing.visible = false;
  }

  private updateTutorialRing(reducedMotion: boolean): void {
    if (this.tutorialKind === 'none' || !this.tutorialId) {
      this.tutorialRing.visible = false;
      return;
    }

    const wave = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.elapsedSec * 4.8);
    const breath = 1.0 + 0.12 * wave;
    this.tutorialRingMat.opacity = 0.62 + 0.34 * wave;
    this.tutorialRing.rotation.y = reducedMotion ? 0 : this.elapsedSec * 0.85;

    if (this.tutorialKind === 'building') {
      const entry = this.mountedBuildings.get(this.tutorialId);
      const slot = entry ? NORDHAFEN_SLOT_MAP[entry.slotId] : undefined;
      if (slot) {
        const radius = Math.max(slot.footprint[0], slot.footprint[1]) * 0.64 * breath;
        const y = slot.position[1] + (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN' ? 0.36 : 0.28);
        this.tutorialRing.position.set(slot.position[0], y, slot.position[2]);
        this.tutorialRing.scale.set(radius, 1, radius);
        this.tutorialRing.visible = true;
        return;
      }
    } else if (this.tutorialKind === 'slot') {
      const slot = NORDHAFEN_SLOT_MAP[this.tutorialId];
      if (slot) {
        const radius = Math.max(slot.footprint[0], slot.footprint[1]) * 0.62 * breath;
        const y = slot.position[1] + (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN' ? 0.36 : 0.28);
        this.tutorialRing.position.set(slot.position[0], y, slot.position[2]);
        this.tutorialRing.scale.set(radius, 1, radius);
        this.tutorialRing.visible = true;
        return;
      }
    } else if (this.tutorialKind === 'vessel') {
      const pos = this.traffic.getVesselWorldPosition(this.tutorialId, this._vecA);
      if (pos) {
        const radius = 6.2 * breath;
        this.tutorialRing.position.set(pos.x, 0.3, pos.z);
        this.tutorialRing.scale.set(radius, 1, radius);
        this.tutorialRing.visible = true;
        return;
      }
    }
    this.tutorialRing.visible = false;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.unsubscribeStore();
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    for (const id of Array.from(this.mountedBuildings.keys())) {
      this.unmountBuilding(id);
    }
    this.buildingsBySlot.clear();
    this.buildingPickMeshes.length = 0;

    this.cameraController.dispose();
    this.environment.dispose();
    this.ocean.dispose();
    this.traffic.dispose();
    this.buildingFactory.dispose();
    this.synergyOverlay.dispose();

    this.buildingColliderMaterial.dispose();
    this.buildingShadowGeom.dispose();
    this.buildingShadowMat.dispose();
    this.selectionRingGeom.dispose();
    this.selectionRingMat.dispose();
    this.tutorialRingGeom.dispose();
    this.tutorialRingMat.dispose();
    this.ghostFallbackGeom.dispose();
    disposeSharedBatcherAssets();

    this.renderer.dispose();
    if (this.ownsCanvas && this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
