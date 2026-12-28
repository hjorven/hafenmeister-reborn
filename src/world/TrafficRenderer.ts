import * as THREE from 'three';
import { STAGE1_VESSELS } from '../data/entities';
import { NORDHAFEN_SLOT_MAP, NORDHAFEN_SPLINES, type SplineWaypoint } from '../data/nordhafen';
import type { PortRates, VesselClassId, VesselEntity, VesselPhase } from '../types/state';
import { GeometryBatcher, getContactShadowTexture } from './GeometryBatcher';

interface VesselVisual {
  id: string;
  classId: VesselClassId;
  colorIndex: number;
  group: THREE.Group;
  hullMesh: THREE.Mesh;
  emissiveMesh: THREE.Mesh;
  sailGroup: THREE.Group | null;
  priorityMarker: THREE.Mesh;
  wakeMesh: THREE.Mesh;
  pickMesh: THREE.Mesh;
  currentYaw: number;
  initialized: boolean;
  lastPhase: VesselPhase | null;
  phaseCurve: THREE.CatmullRomCurve3 | null;
  wasBerthed: boolean;
  sailOpenFactor: number;
  speedFactor: number;
  worldPos: THREE.Vector3;
  dispose: () => void;
}

interface VanState {
  lane: 0 | 1; // 0 = eastbound (Z=-26.8), 1 = westbound (Z=-29.4)
  x: number;
  speed: number;
  colorHex: number;
}

interface GullState {
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  speed: number;
  phase: number;
  direction: 1 | -1;
}

interface StrollerState {
  x: number;
  z: number;
  minX: number;
  maxX: number;
  speed: number;
  direction: 1 | -1;
  phase: number;
  coatColorHex: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function shortestAngleDiff(from: number, to: number): number {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function buildCurve(points: SplineWaypoint[]): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(
    points.map((pt) => new THREE.Vector3(pt.x, 0, pt.z)),
    false,
    'catmullrom',
    0.45,
  );
}

function parseHexColor(hexStr: string, fallback: number): number {
  if (!hexStr) return fallback;
  const cleaned = hexStr.startsWith('#') ? hexStr.slice(1) : hexStr;
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Creates a tapered ribbon BufferGeometry extending astern (-Z) from the vessel stern
 * with UV.y = 0 at the stern and UV.y = 1 at the wide trailing tail.
 */
function createTaperedWakeGeometry(
  sternWidth: number,
  tailWidth: number,
  length: number,
): THREE.BufferGeometry {
  const hw0 = sternWidth * 0.5;
  const hw1 = tailWidth * 0.5;
  // Subdivided along length for smooth perspective UV interpolation
  const segs = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const v = i / segs;
    const hw = hw0 + (hw1 - hw0) * v;
    const z = -v * length;
    positions.push(-hw, 0, z, hw, 0, z);
    uvs.push(0, v, 1, v);
  }
  for (let i = 0; i < segs; i++) {
    const row = i * 2;
    indices.push(row, row + 2, row + 1, row + 1, row + 2, row + 3);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

const WAKE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WAKE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uNightFactor;
  varying vec2 vUv;

  void main() {
    float x = abs(vUv.x - 0.5) * 2.0; // 0 = center, 1 = outer ribbon edge
    float y = vUv.y;                  // 0 = stern, 1 = tail

    // Scrolling ripple pattern flowing astern away from hull
    float flow = y * 10.0 - uTime * 3.8;
    float rippleA = sin(flow + x * 4.5) * 0.5 + 0.5;
    float rippleB = cos(flow * 1.45 - x * 6.0) * 0.5 + 0.5;
    float foamTex = 0.55 + 0.45 * (rippleA * 0.65 + rippleB * 0.35);

    // Crisp outer Kelvin V-wake arms widening naturally along tapered quad
    float armPos = mix(0.28, 0.72, pow(y, 0.85));
    float armWidth = mix(0.18, 0.24, y);
    float vArm = exp(-pow((x - armPos) / armWidth, 2.0)) * (0.72 + 0.28 * rippleA);

    // Soft central aerated propeller wash
    float propWash = exp(-pow(x / mix(0.32, 0.18, y), 2.0)) * (1.0 - smoothstep(0.0, 0.75, y)) * 0.52;

    // Clean fade-in right behind stern, fade-out toward tail & lateral edges (zero hard quad edges!)
    float sternFade = smoothstep(0.0, 0.09, y);
    float tailFade = pow(1.0 - clamp(y, 0.0, 1.0), 1.45);
    float sideFade = smoothstep(1.0, 0.78, x);

    float alpha = clamp((vArm + propWash) * foamTex * sternFade * tailFade * sideFade, 0.0, 0.74);
    alpha *= mix(0.82, 0.46, uNightFactor);
    if (alpha < 0.01) discard;

    vec3 foamCol = mix(vec3(0.96, 0.99, 1.0), vec3(0.56, 0.72, 0.86), uNightFactor * 0.72);
    gl_FragColor = vec4(foamCol, alpha);
  }
`;

/**
 * Renders Stage 1 maritime & coastal traffic:
 * - Watertight handcrafted sailboats (furling sails), motor yachts, and fishing cutters
 * - Continuous per-vessel CatmullRomCurve3 transitions starting from exact worldPos
 *   (ZERO jumps at buoys, ZERO pier teleportation on timeout/full-harbor departure!)
 * - Continuous UV-animated V-wake ribbons attached directly to moving vessel sterns
 * - Instanced vessel contact shadows, coastal delivery vans, and high-soaring seagulls
 */
export class TrafficRenderer {
  public readonly group = new THREE.Group();
  private readonly vessels = new Map<string, VesselVisual>();
  private readonly pickableMeshes: THREE.Mesh[] = [];

  // Shared materials
  private readonly hullMaterial: THREE.MeshStandardMaterial;
  private readonly sailMaterial: THREE.MeshStandardMaterial;
  private readonly navGlowMaterial: THREE.MeshStandardMaterial;
  private readonly priorityMaterial: THREE.MeshBasicMaterial;
  private readonly pickMaterial: THREE.MeshBasicMaterial;
  private readonly wakeRibbonMaterial: THREE.ShaderMaterial;
  private readonly wakeTimeUniform: THREE.IUniform<number>;
  private readonly wakeNightUniform: THREE.IUniform<number>;

  // Shared tapered V-wake ribbon geometries per class
  private readonly wakeGeoms: Record<VesselClassId, THREE.BufferGeometry>;

  // Pre-validated maritime spline graph from NORDHAFEN_SPLINES
  private readonly inboundCurve: THREE.CatmullRomCurve3;
  private readonly entryCurves: THREE.CatmullRomCurve3[];
  private readonly exitCurves: THREE.CatmullRomCurve3[];
  private readonly anchoragePoints: THREE.Vector3[];

  // Instanced vessel water contact shadows (1 DC)
  private readonly maxVesselShadows = 16;
  private readonly shadowMesh: THREE.InstancedMesh;
  private readonly shadowGeom: THREE.PlaneGeometry;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  // Instanced coastal delivery vans (1 DC)
  private readonly vanMesh: THREE.InstancedMesh;
  private readonly vanGeom: THREE.BufferGeometry;
  private readonly vans: VanState[];

  // Instanced gliding seagulls (1 DC)
  private readonly gullMesh: THREE.InstancedMesh;
  private readonly gullGeom: THREE.BufferGeometry;
  private readonly gullMat: THREE.MeshStandardMaterial;
  private readonly gulls: GullState[];

  // Instanced miniature boardwalk promenade strollers (1 DC)
  private readonly strollerMesh: THREE.InstancedMesh;
  private readonly strollerGeom: THREE.BufferGeometry;
  private readonly strollers: StrollerState[];

  // Shared priority mast pennant geometry
  private readonly priorityGeom: THREE.BufferGeometry;

  // Pre-allocated scratch math objects (ZERO per-frame GC!)
  private readonly _pt = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _color = new THREE.Color();
  private readonly _activeIdsScratch = new Set<string>();

  constructor(scene: THREE.Scene) {
    this.group.name = 'nordhafen_traffic';

    this.hullMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.12,
    });

    this.sailMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    this.navGlowMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0xffffff,
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });

    // Shared golden triangular nautical mast pennant for prioritized vessels (no floating diamonds!)
    this.priorityMaterial = new THREE.MeshBasicMaterial({
      color: 0xf5c428,
      side: THREE.DoubleSide,
    });

    this.pickMaterial = new THREE.MeshBasicMaterial({ visible: false });
    const pennantVerts = new Float32Array([
      0, 0.24, 0,
      0, -0.24, 0,
      0, 0.02, -1.65,
    ]);
    this.priorityGeom = new THREE.BufferGeometry();
    this.priorityGeom.setAttribute('position', new THREE.BufferAttribute(pennantVerts, 3));
    this.priorityGeom.computeVertexNormals();

    // Shared UV-animated continuous V-wake ribbon shader material (1 shader across all vessels)
    this.wakeTimeUniform = { value: 0 };
    this.wakeNightUniform = { value: 0 };
    this.wakeRibbonMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.wakeTimeUniform,
        uNightFactor: this.wakeNightUniform,
      },
      vertexShader: WAKE_VERTEX_SHADER,
      fragmentShader: WAKE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.wakeGeoms = {
      sailboat: createTaperedWakeGeometry(1.4, 4.4, 8.5),
      motor_yacht: createTaperedWakeGeometry(2.1, 6.0, 11.0),
      fishing_cutter: createTaperedWakeGeometry(2.0, 5.4, 9.6),
    };

    // Build pre-validated maritime spline graph
    this.inboundCurve = buildCurve(NORDHAFEN_SPLINES.inboundApproach);
    this.entryCurves = NORDHAFEN_SPLINES.berthEntryArcs.map(buildCurve);
    this.exitCurves = NORDHAFEN_SPLINES.berthExitArcs.map(buildCurve);
    this.anchoragePoints = NORDHAFEN_SPLINES.anchorageBuoys.map(
      (b) => new THREE.Vector3(b.x, 0, b.z),
    );

    // 1. Instanced vessel contact water shadows (1 draw call)
    this.shadowGeom = new THREE.PlaneGeometry(1, 1);
    this.shadowGeom.rotateX(-Math.PI * 0.5);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.InstancedMesh(
      this.shadowGeom,
      this.shadowMat,
      this.maxVesselShadows,
    );
    this.shadowMesh.name = 'vessel_contact_shadows';
    this.shadowMesh.count = 0;
    this.shadowMesh.frustumCulled = false;
    this.group.add(this.shadowMesh);

    // 2. Instanced coastal delivery vans along coastal road (1 draw call)
    const vanBatch = new GeometryBatcher();
    vanBatch.addBox(3.4, 1.35, 1.65, 0xffffff, { x: -0.25, y: 0.95, z: 0 });
    vanBatch.addBox(1.2, 1.05, 1.55, 0xe8edf2, { x: 1.75, y: 0.8, z: 0 });
    vanBatch.addBox(0.18, 0.55, 1.4, 0x324354, { x: 2.32, y: 0.98, z: 0 });
    for (const wx of [-1.2, 1.5]) {
      for (const wz of [-0.82, 0.82]) {
        vanBatch.addCylinder(0.32, 0.32, 0.22, 8, 0x262c33, {
          x: wx,
          y: 0.32,
          z: wz,
          rx: Math.PI * 0.5,
        });
      }
    }
    this.vanGeom = vanBatch.build();
    this.vanMesh = new THREE.InstancedMesh(this.vanGeom, this.hullMaterial, 4);
    this.vanMesh.name = 'coastal_delivery_vans';
    this.vanMesh.castShadow = true;
    this.vanMesh.frustumCulled = false;
    this.vans = [
      { lane: 0, x: -72, speed: 12.5, colorHex: 0xf4f6f8 },
      { lane: 1, x: 58, speed: 13.8, colorHex: 0x3b8ea5 },
      { lane: 0, x: 14, speed: 11.4, colorHex: 0xd97248 },
      { lane: 1, x: -34, speed: 14.2, colorHex: 0xe6e2d8 },
    ];
    for (let i = 0; i < this.vans.length; i++) {
      this._color.setHex(this.vans[i]!.colorHex);
      this.vanMesh.setColorAt(i, this._color);
    }
    if (this.vanMesh.instanceColor) this.vanMesh.instanceColor.needsUpdate = true;
    this.group.add(this.vanMesh);

    // 3. Instanced gliding coastal seagulls (1 draw call)
    const gullBatch = new GeometryBatcher();
    gullBatch.addBox(0.24, 0.16, 0.72, 0xf7f9fb, { y: 0, shadeBottom: 0.04 });
    gullBatch.addBox(0.85, 0.05, 0.26, 0xffffff, { x: 0.44, y: 0.08, z: 0.04, rz: 0.24, ry: -0.18 });
    gullBatch.addBox(0.85, 0.05, 0.26, 0xffffff, { x: -0.44, y: 0.08, z: 0.04, rz: -0.24, ry: 0.18 });
    gullBatch.addBox(0.32, 0.05, 0.22, 0x3a4652, { x: 0.92, y: 0.14, z: -0.04, rz: 0.06, ry: -0.25 });
    gullBatch.addBox(0.32, 0.05, 0.22, 0x3a4652, { x: -0.92, y: 0.14, z: -0.04, rz: -0.06, ry: 0.25 });
    this.gullGeom = gullBatch.build();
    this.gullMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.75,
      metalness: 0.0,
    });

    // Soaring coastal seagulls strictly >= 15m altitude (16.8m-22.8m) so birds clear every roof & mast
    this.gulls = [
      { centerX: 8, centerZ: 24, radiusX: 24, radiusZ: 16, baseY: 18.2, speed: 0.34, phase: 0.2, direction: 1 },
      { centerX: -12, centerZ: 28, radiusX: 28, radiusZ: 18, baseY: 20.5, speed: 0.29, phase: 1.7, direction: -1 },
      { centerX: 26, centerZ: 36, radiusX: 16, radiusZ: 14, baseY: 19.6, speed: 0.38, phase: 3.1, direction: 1 },
      { centerX: -24, centerZ: 22, radiusX: 20, radiusZ: 13, baseY: 17.4, speed: 0.36, phase: 4.5, direction: 1 },
      { centerX: 2, centerZ: 34, radiusX: 32, radiusZ: 20, baseY: 22.8, speed: 0.25, phase: 2.4, direction: -1 },
      { centerX: 18, centerZ: 20, radiusX: 18, radiusZ: 11, baseY: 16.8, speed: 0.4, phase: 5.2, direction: -1 },
      { centerX: -6, centerZ: 42, radiusX: 22, radiusZ: 15, baseY: 21.4, speed: 0.31, phase: 0.9, direction: 1 },
      { centerX: 30, centerZ: 28, radiusX: 14, radiusZ: 12, baseY: 18.8, speed: 0.42, phase: 3.8, direction: -1 },
    ];
    this.gullMesh = new THREE.InstancedMesh(this.gullGeom, this.gullMat, this.gulls.length);
    this.gullMesh.name = 'nordhafen_seagulls';
    this.gullMesh.frustumCulled = false;
    this.group.add(this.gullMesh);

    // 4. Instanced stylized miniature coastal visitors strolling along wooden boardwalk (1 draw call!)
    // White-coated torso tinted cleanly per instance via instanceColor (yellow, red, navy, teal, cream)
    const personBatch = new GeometryBatcher();
    personBatch.addCylinder(0.11, 0.13, 0.62, 6, 0x323d4a, { x: -0.09, y: 0.31, z: 0 }); // leg L
    personBatch.addCylinder(0.11, 0.13, 0.62, 6, 0x323d4a, { x: 0.09, y: 0.31, z: 0 }); // leg R
    personBatch.addCylinder(0.24, 0.3, 0.82, 7, 0xffffff, { y: 0.98 }); // coastal raincoat torso
    personBatch.addSphere(0.19, 7, 6, 0xf2d2b6, { y: 1.56 }); // head
    personBatch.addCylinder(0.21, 0.22, 0.12, 7, 0xffffff, { y: 1.7 }); // knit beanie / cap
    this.strollerGeom = personBatch.build();

    // Strictly inside boardwalk stroller lane Z in [-2.55, -1.75], X in [-38, +38] (zero prop clipping!)
    this.strollers = [
      { x: -32, z: -2.15, minX: -38, maxX: -12, speed: 1.35, direction: 1, phase: 0.2, coatColorHex: 0xf0be2b },
      { x: -24, z: -1.85, minX: -37, maxX: -4, speed: 1.18, direction: -1, phase: 1.4, coatColorHex: 0xd14334 },
      { x: -16, z: -2.42, minX: -35, maxX: 12, speed: 1.42, direction: 1, phase: 2.3, coatColorHex: 0x225582 },
      { x: -8, z: -1.95, minX: -28, maxX: 22, speed: 1.24, direction: 1, phase: 3.1, coatColorHex: 0x1e8a9c },
      { x: -2, z: -2.35, minX: -22, maxX: 26, speed: 1.12, direction: -1, phase: 4.0, coatColorHex: 0xf4eee2 },
      { x: 6, z: -1.82, minX: -18, maxX: 34, speed: 1.38, direction: 1, phase: 0.8, coatColorHex: 0xf0be2b },
      { x: 14, z: -2.48, minX: -10, maxX: 38, speed: 1.22, direction: -1, phase: 2.7, coatColorHex: 0xd14334 },
      { x: 22, z: -2.05, minX: -4, maxX: 37, speed: 1.3, direction: 1, phase: 5.1, coatColorHex: 0x225582 },
      { x: 30, z: -2.38, minX: 6, maxX: 38, speed: 1.15, direction: -1, phase: 1.9, coatColorHex: 0x1e8a9c },
      { x: 35, z: -1.88, minX: 10, maxX: 38, speed: 1.28, direction: -1, phase: 3.6, coatColorHex: 0xf4eee2 },
    ];
    this.strollerMesh = new THREE.InstancedMesh(
      this.strollerGeom,
      this.hullMaterial,
      this.strollers.length,
    );
    this.strollerMesh.name = 'promenade_strollers';
    this.strollerMesh.castShadow = true;
    this.strollerMesh.frustumCulled = false;
    for (let i = 0; i < this.strollers.length; i++) {
      this._color.setHex(this.strollers[i]!.coatColorHex);
      this.strollerMesh.setColorAt(i, this._color);
    }
    if (this.strollerMesh.instanceColor) this.strollerMesh.instanceColor.needsUpdate = true;
    this.group.add(this.strollerMesh);

    scene.add(this.group);
  }

  public getPickableMeshes(): THREE.Mesh[] {
    return this.pickableMeshes;
  }

  public getVesselWorldPosition(vesselId: string, out: THREE.Vector3): THREE.Vector3 | null {
    const v = this.vessels.get(vesselId);
    if (!v) return null;
    return out.copy(v.worldPos);
  }

  public setNightFactor(nightFactor: number): void {
    this.navGlowMaterial.emissiveIntensity = 0.16 + nightFactor * 1.85;
    this.wakeNightUniform.value = nightFactor;
  }

  /**
   * Builds a continuous per-vessel CatmullRomCurve3 starting strictly from visual.worldPos
   * so vessels NEVER snap backward at buoys or teleport to piers on timeout/full-harbor departure!
   */
  private buildContinuousPhaseCurve(
    visual: VesselVisual,
    entity: VesselEntity,
    bayIdx: number,
  ): void {
    const entryArc = NORDHAFEN_SPLINES.berthEntryArcs[bayIdx] ?? NORDHAFEN_SPLINES.berthEntryArcs[0]!;
    const exitArc = NORDHAFEN_SPLINES.berthExitArcs[bayIdx] ?? NORDHAFEN_SPLINES.berthExitArcs[0]!;
    const buoyPt = this.anchoragePoints[bayIdx] ?? this.anchoragePoints[0]!;
    const slipEnd = entryArc[entryArc.length - 1] ?? { x: -27, z: 10.5 };

    // On initial spawn, adopt the canonical spline cleanly
    if (!visual.initialized) {
      if (entity.phase === 'approaching') {
        visual.phaseCurve = this.inboundCurve;
        visual.wasBerthed = false;
      } else if (entity.phase === 'anchored') {
        visual.phaseCurve = null;
        visual.wasBerthed = false;
      } else if (entity.phase === 'berthing') {
        visual.phaseCurve = this.entryCurves[bayIdx] ?? this.entryCurves[0]!;
        visual.wasBerthed = true;
      } else if (entity.phase === 'working') {
        visual.phaseCurve = null;
        visual.wasBerthed = true;
      } else {
        visual.phaseCurve = this.exitCurves[bayIdx] ?? this.exitCurves[0]!;
        visual.wasBerthed = true;
      }
      return;
    }

    // Live phase transition: ALWAYS start strictly at visual.worldPos!
    const sx = visual.worldPos.x;
    const sz = visual.worldPos.z;
    const startPt = new THREE.Vector3(sx, 0, sz);

    if (entity.phase === 'approaching') {
      visual.phaseCurve = this.inboundCurve;
      visual.wasBerthed = false;
      return;
    }

    if (entity.phase === 'anchored') {
      // Smooth short curve from current approach position gently out to assigned anchorage buoy
      const midX = (sx + buoyPt.x) * 0.5 + 1.5;
      const midZ = (sz + buoyPt.z) * 0.5;
      visual.phaseCurve = new THREE.CatmullRomCurve3(
        [startPt, new THREE.Vector3(midX, 0, midZ), buoyPt.clone()],
        false,
        'catmullrom',
        0.45,
      );
      return;
    }

    if (entity.phase === 'berthing') {
      visual.wasBerthed = true;
      const pts: THREE.Vector3[] = [startPt];
      // Route cleanly through outer turning zone if seaward of it (avoids doubling back)
      if (sz > 42) {
        pts.push(new THREE.Vector3(14, 0, 42));
      }
      const mid1 = entryArc[1];
      const mid2 = entryArc[2];
      if (mid1 && Math.hypot(mid1.x - sx, mid1.z - sz) > 6) {
        pts.push(new THREE.Vector3(mid1.x, 0, mid1.z));
      }
      if (mid2 && Math.hypot(mid2.x - sx, mid2.z - sz) > 5) {
        pts.push(new THREE.Vector3(mid2.x, 0, mid2.z));
      }
      pts.push(new THREE.Vector3(slipEnd.x, 0, slipEnd.z));
      visual.phaseCurve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.45);
      return;
    }

    if (entity.phase === 'working') {
      visual.wasBerthed = true;
      visual.phaseCurve = null;
      return;
    }

    // 'departing':
    if (visual.wasBerthed) {
      // Smooth one-way exit arc directly from current slip position out to open sea (-22, 96)
      const pts: THREE.Vector3[] = [startPt];
      for (let i = 1; i < exitArc.length; i++) {
        const wp = exitArc[i];
        if (wp) pts.push(new THREE.Vector3(wp.x, 0, wp.z));
      }
      visual.phaseCurve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.45);
    } else {
      // Turned away from anchorage/approach because harbor is full:
      // Wide, graceful seaward U-turn starting strictly at visual.worldPos — NEVER teleports to pier!
      const turnX = sx - 16;
      const turnZ = Math.max(58, sz + 8);
      visual.phaseCurve = new THREE.CatmullRomCurve3(
        [
          startPt,
          new THREE.Vector3(turnX, 0, turnZ),
          new THREE.Vector3(-14, 0, 72),
          new THREE.Vector3(-22, 0, 96),
        ],
        false,
        'catmullrom',
        0.45,
      );
    }
  }

  /**
   * Reconciles active vessels from simulation state and smoothly animates
   * continuous curves, hull bobbing, furling sails, flowing V-wakes, vans, and seagulls.
   */
  public update(
    vesselRecord: Record<string, VesselEntity>,
    rates: PortRates,
    renderClockSec: number,
    elapsedSec: number,
    dtSec: number,
    nightFactor: number,
    reducedMotion: boolean,
  ): void {
    this.wakeTimeUniform.value = elapsedSec;

    // 1. Reconcile added / removed vessels (zero per-frame heap allocations)
    this._activeIdsScratch.clear();
    for (const id in vesselRecord) {
      this._activeIdsScratch.add(id);
      const entity = vesselRecord[id];
      if (!entity) continue;
      if (!this.vessels.has(id)) {
        const visual = this.createVesselVisual(entity);
        this.vessels.set(id, visual);
        this.group.add(visual.group);
        this.pickableMeshes.push(visual.pickMesh);
      }
    }

    for (const [id, visual] of this.vessels.entries()) {
      if (!this._activeIdsScratch.has(id)) {
        this.group.remove(visual.group);
        const pickIdx = this.pickableMeshes.indexOf(visual.pickMesh);
        if (pickIdx >= 0) this.pickableMeshes.splice(pickIdx, 1);
        visual.dispose();
        this.vessels.delete(id);
      }
    }

    // 2. Evaluate continuous per-vessel spline positions, smooth heading, bobbing, sails & V-wakes
    let shadowIdx = 0;
    const motionScale = reducedMotion ? 0.25 : 1.0;

    for (const [id, visual] of this.vessels.entries()) {
      const entity = vesselRecord[id];
      if (!entity) continue;

      const bayFromSlot = entity.berthSlotId
        ? NORDHAFEN_SLOT_MAP[entity.berthSlotId]?.berthBayIndex
        : undefined;
      const bayIdx = ((bayFromSlot ?? entity.laneIndex) % 4 + 4) % 4;
      const entryArc = NORDHAFEN_SPLINES.berthEntryArcs[bayIdx] ?? NORDHAFEN_SPLINES.berthEntryArcs[0]!;
      const slipEnd = entryArc[entryArc.length - 1] ?? { x: -27, z: 10.5 };
      const buoyPt = this.anchoragePoints[bayIdx] ?? this.anchoragePoints[0]!;

      // Rebuild continuous transition curve ONLY on phase changes
      if (visual.lastPhase !== entity.phase) {
        this.buildContinuousPhaseCurve(visual, entity, bayIdx);
        visual.lastPhase = entity.phase;
      }

      const duration = Math.max(0.1, entity.phaseDurationSec);
      const phaseAge = Math.max(0, renderClockSec - entity.phaseStartedAtSec);
      const rawT = clamp(phaseAge / duration, 0, 1);

      let targetYaw = visual.currentYaw;
      let targetSpeed = 0;

      if (entity.phase === 'approaching') {
        const curve = visual.phaseCurve ?? this.inboundCurve;
        curve.getPoint(rawT, this._pt);
        curve.getTangent(rawT, this._tan);
        targetYaw = Math.atan2(this._tan.x, this._tan.z);
        targetSpeed = 1.0;
      } else if (entity.phase === 'anchored') {
        if (visual.phaseCurve && phaseAge < 4.0) {
          // Smooth 4-second glide from approach end onto assigned anchorage buoy
          const anchorT = smoothstep(phaseAge / 4.0);
          visual.phaseCurve.getPoint(anchorT, this._pt);
          visual.phaseCurve.getTangent(anchorT, this._tan);
          targetYaw = Math.atan2(this._tan.x, this._tan.z);
          targetSpeed = Math.max(0, 1.0 - anchorT) * 0.65;
        } else {
          // Gently swinging/weathering at anchor around assigned buoy
          const swingAngle = Math.sin(elapsedSec * 0.32 + bayIdx * 1.4) * 0.35;
          this._pt.set(
            buoyPt.x + Math.sin(swingAngle) * 1.1,
            0,
            buoyPt.z + Math.cos(swingAngle) * 1.1,
          );
          targetYaw = Math.PI + swingAngle * 0.55;
          targetSpeed = 0.0;
        }
      } else if (entity.phase === 'berthing') {
        const curve = visual.phaseCurve ?? this.entryCurves[bayIdx] ?? this.entryCurves[0]!;
        const t = smoothstep(rawT);
        curve.getPoint(t, this._pt);
        curve.getTangent(t, this._tan);
        targetYaw = Math.atan2(this._tan.x, this._tan.z);
        targetSpeed = rawT < 0.9 ? 0.85 * (1.0 - rawT * 0.4) : 0.0;
      } else if (entity.phase === 'working') {
        // Moored steadily inside the slip facing the quay (yaw = PI)
        this._pt.set(slipEnd.x, 0, slipEnd.z);
        targetYaw = Math.PI;
        targetSpeed = 0.0;
      } else {
        // 'departing': continuous exit from slip OR wide seaward U-turn from anchorage
        const curve = visual.phaseCurve ?? this.exitCurves[bayIdx] ?? this.exitCurves[0]!;
        const t = smoothstep(rawT);
        curve.getPoint(t, this._pt);
        curve.getTangent(t, this._tan);
        targetYaw = Math.atan2(this._tan.x, this._tan.z);
        targetSpeed = clamp(rawT * 4.5, 0.2, 1.0);
      }

      // Subtle maritime pitch & roll hull bobbing
      const seedOffset = (entity.laneIndex + 1) * 1.37 + visual.colorIndex * 0.85;
      const heaveY = Math.sin(elapsedSec * 1.7 + seedOffset) * 0.09 * motionScale;
      const rollZ = Math.sin(elapsedSec * 1.4 + seedOffset * 1.3) * 0.04 * motionScale;
      const pitchX = Math.cos(elapsedSec * 1.9 + seedOffset) * 0.026 * motionScale;

      if (!visual.initialized) {
        visual.currentYaw = targetYaw;
        visual.worldPos.set(this._pt.x, heaveY, this._pt.z);
        visual.speedFactor = targetSpeed;
        visual.initialized = true;
      } else {
        const yawAlpha = 1 - Math.exp(-5.0 * dtSec);
        visual.currentYaw += shortestAngleDiff(visual.currentYaw, targetYaw) * yawAlpha;

        // Critically damped XZ smoothing guarantees silky 60-FPS glide across phase handoffs
        const posAlpha = 1 - Math.exp(-10 * dtSec);
        visual.worldPos.x += (this._pt.x - visual.worldPos.x) * posAlpha;
        visual.worldPos.y = heaveY;
        visual.worldPos.z += (this._pt.z - visual.worldPos.z) * posAlpha;

        const speedAlpha = 1 - Math.exp(-3.5 * dtSec);
        visual.speedFactor += (targetSpeed - visual.speedFactor) * speedAlpha;
      }

      visual.group.position.copy(visual.worldPos);
      visual.group.rotation.set(pitchX, visual.currentYaw, rollZ);

      // Continuous flowing V-wake ribbon attached cleanly at stern waterline
      const wakeStrength = reducedMotion ? visual.speedFactor * 0.5 : visual.speedFactor;
      if (wakeStrength > 0.03) {
        visual.wakeMesh.visible = true;
        visual.wakeMesh.scale.set(0.5 + 0.5 * wakeStrength, 1, wakeStrength);
        // Counter-act hull heave slightly so wake sits flat on water surface (Y = 0.08)
        visual.wakeMesh.position.y = 0.08 - heaveY;
      } else {
        visual.wakeMesh.visible = false;
      }

      // Smoothly furl sailboat sails when working / anchored, unfurl when underway!
      if (visual.sailGroup) {
        const targetOpen = entity.phase === 'working' ? 0.14 : entity.phase === 'anchored' ? 0.25 : 1.0;
        const sailAlpha = 1 - Math.exp(-3.5 * dtSec);
        visual.sailOpenFactor += (targetOpen - visual.sailOpenFactor) * sailAlpha;
        visual.sailGroup.scale.set(
          0.35 + 0.65 * visual.sailOpenFactor,
          visual.sailOpenFactor,
          0.35 + 0.65 * visual.sailOpenFactor,
        );
      }

      // Nautical golden masthead pennant gently fluttering in the sea breeze
      visual.priorityMarker.visible = entity.priority;
      if (entity.priority) {
        visual.priorityMarker.rotation.y =
          Math.sin(elapsedSec * 5.2 + seedOffset) * (reducedMotion ? 0.06 : 0.26);
      }

      // Update vessel water contact shadow instance (from smoothed worldPos)
      if (shadowIdx < this.maxVesselShadows) {
        const def = STAGE1_VESSELS[visual.classId];
        this._pos.set(visual.worldPos.x, 0.05, visual.worldPos.z);
        this._euler.set(0, visual.currentYaw, 0);
        this._quat.setFromEuler(this._euler);
        this._scale.set(def.visualLengthM * 0.56, 1, def.visualLengthM * 1.18);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.shadowMesh.setMatrixAt(shadowIdx, this._mat4);
        shadowIdx++;
      }
    }

    this.shadowMesh.count = shadowIdx;
    if (shadowIdx > 0) this.shadowMesh.instanceMatrix.needsUpdate = true;

    // 3. Advance instanced coastal delivery vans proportional to hinterland throughput
    this.updateDeliveryVans(rates, dtSec, reducedMotion);

    // 4. Advance instanced gliding seagulls over the cove
    this.updateSeagulls(elapsedSec, nightFactor, reducedMotion);

    // 5. Advance 10 charming miniature coastal visitors strolling along wooden boardwalk
    this.updateStrollers(elapsedSec, dtSec, nightFactor, reducedMotion);
  }

  private updateDeliveryVans(rates: PortRates, dtSec: number, reducedMotion: boolean): void {
    const hinterland = Math.max(1, rates.links.hinterland);
    const activeVans = clamp(Math.ceil(hinterland / 6), 1, this.vans.length);
    const speedMult = (reducedMotion ? 0.35 : 1.0) * clamp(0.75 + rates.effectiveThroughput / 28, 0.75, 1.85);

    this.vanMesh.count = activeVans;
    for (let i = 0; i < activeVans; i++) {
      const van = this.vans[i]!;
      const dir = van.lane === 0 ? 1 : -1;
      van.x += dir * van.speed * speedMult * dtSec;
      if (van.x > 102) van.x = -102;
      if (van.x < -102) van.x = 102;

      const laneZ = van.lane === 0 ? -26.8 : -29.3;
      this._pos.set(van.x, 2.08, laneZ);
      this._euler.set(0, dir > 0 ? 0 : Math.PI, 0);
      this._quat.setFromEuler(this._euler);
      this._scale.set(1, 1, 1);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.vanMesh.setMatrixAt(i, this._mat4);
    }
    this.vanMesh.instanceMatrix.needsUpdate = true;
  }

  private updateSeagulls(elapsedSec: number, nightFactor: number, reducedMotion: boolean): void {
    const count = nightFactor > 0.75 ? 3 : this.gulls.length;
    this.gullMesh.count = count;
    const speedScale = reducedMotion ? 0.3 : 1.0;

    for (let i = 0; i < count; i++) {
      const g = this.gulls[i]!;
      const angle = elapsedSec * g.speed * speedScale * g.direction + g.phase;
      const x = g.centerX + Math.cos(angle) * g.radiusX;
      const z = g.centerZ + Math.sin(angle) * g.radiusZ;
      const vx = -Math.sin(angle) * g.radiusX * g.direction;
      const vz = Math.cos(angle) * g.radiusZ * g.direction;
      const yaw = Math.atan2(vx, vz);
      const y = g.baseY + Math.sin(elapsedSec * 1.1 + g.phase * 2) * 1.15;
      const bankRoll = 0.24 * g.direction + Math.sin(elapsedSec * 2.2 + g.phase) * 0.08;

      this._pos.set(x, y, z);
      this._euler.set(0, yaw, bankRoll, 'YXZ');
      this._quat.setFromEuler(this._euler);
      this._scale.set(1, 1, 1);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.gullMesh.setMatrixAt(i, this._mat4);
    }
    this.gullMesh.instanceMatrix.needsUpdate = true;
  }

  private updateStrollers(
    elapsedSec: number,
    dtSec: number,
    nightFactor: number,
    reducedMotion: boolean,
  ): void {
    // Quieter promenade late at night, lively bustling boardwalk by day & golden hour
    const activeCount = nightFactor > 0.78 ? 4 : this.strollers.length;
    this.strollerMesh.count = activeCount;
    const speedScale = reducedMotion ? 0.35 : 1.0;

    for (let i = 0; i < activeCount; i++) {
      const st = this.strollers[i]!;
      st.x += st.direction * st.speed * speedScale * dtSec;
      if (st.x >= st.maxX) {
        st.x = st.maxX;
        st.direction = -1;
      } else if (st.x <= st.minX) {
        st.x = st.minX;
        st.direction = 1;
      }
      // Subtle leisurely walking bob & slight stride sway
      const walkStep = elapsedSec * 6.5 * speedScale + st.phase;
      const bobY = 2.08 + Math.abs(Math.sin(walkStep)) * (reducedMotion ? 0.02 : 0.085);
      const swayZ = Math.sin(walkStep) * (reducedMotion ? 0.01 : 0.045);
      const yaw = st.direction > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      this._pos.set(st.x, bobY, st.z);
      this._euler.set(0, yaw, swayZ, 'YXZ');
      this._quat.setFromEuler(this._euler);
      this._scale.set(1, 1, 1);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.strollerMesh.setMatrixAt(i, this._mat4);
    }
    this.strollerMesh.instanceMatrix.needsUpdate = true;
  }

  private createVesselVisual(entity: VesselEntity): VesselVisual {
    const def = STAGE1_VESSELS[entity.classId];
    const palette = def.hullPalette;
    const hullColorHex = parseHexColor(
      palette[Math.abs(entity.colorIndex) % palette.length] ?? '#1B4965',
      0x1b4965,
    );

    const hullBatch = new GeometryBatcher();
    const glowBatch = new GeometryBatcher();
    let sailGroup: THREE.Group | null = null;
    let sailGeomToDispose: THREE.BufferGeometry | null = null;

    if (entity.classId === 'sailboat') {
      // Handcrafted 7.5m Nordic coastal sailing yacht
      hullBatch.addBoatHull(2.35, 1.18, 7.6, hullColorHex, { y: 0.26 });
      hullBatch.addBoatHull(2.39, 0.16, 7.42, 0xf7f9fb, { y: 0.04 });
      hullBatch.addBoatHull(2.38, 0.14, 7.54, 0x16334a, { y: 0.68 });
      hullBatch.addBoatHull(2.26, 0.18, 7.32, 0xf5f7f9, { y: 0.88 });
      hullBatch.addBoatHull(1.94, 0.14, 6.45, 0xc9a374, { y: 0.94 });
      hullBatch.addBox(1.42, 0.54, 2.55, 0xf7f9fb, { y: 1.24, z: 0.05 });
      hullBatch.addBox(1.46, 0.24, 1.85, 0x1b3652, { y: 1.28, z: 0.05 });
      hullBatch.addBox(0.95, 0.22, 0.14, 0x1b3652, { y: 1.28, z: 1.32 });
      hullBatch.addBox(0.68, 0.12, 0.65, 0x3b4d5e, { y: 1.54, z: 0.68 });
      hullBatch.addBox(0.32, 0.3, 1.65, 0xc9a374, { x: -0.68, y: 1.12, z: -2.15 });
      hullBatch.addBox(0.32, 0.3, 1.65, 0xc9a374, { x: 0.68, y: 1.12, z: -2.15 });
      hullBatch.addBox(0.08, 0.52, 0.08, 0xd8e0e8, { x: -0.78, y: 1.22, z: -3.45 });
      hullBatch.addBox(0.08, 0.52, 0.08, 0xd8e0e8, { x: 0.78, y: 1.22, z: -3.45 });
      hullBatch.addBox(1.62, 0.07, 0.07, 0xd8e0e8, { x: 0, y: 1.46, z: -3.45 });
      hullBatch.addTorus(0.28, 0.04, 6, 12, 0xd8e0e8, { x: 0, y: 1.32, z: -2.75 });
      hullBatch.addCylinder(0.065, 0.095, 6.3, 6, 0xdbe2e8, { y: 4.15, z: 0.45 });
      hullBatch.addBox(1.38, 0.055, 0.065, 0xdbe2e8, { y: 4.55, z: 0.45 });
      hullBatch.addBox(0.96, 0.05, 0.06, 0xdbe2e8, { y: 5.9, z: 0.45 });
      hullBatch.addCylinder(0.05, 0.055, 2.95, 6, 0xdbe2e8, { y: 2.02, z: -1.0, rx: Math.PI * 0.5 });
      glowBatch.addSphere(0.11, 6, 4, 0xff4c4c, { x: -0.84, y: 1.08, z: 1.9, shadeBottom: 0 });
      glowBatch.addSphere(0.11, 6, 4, 0x3ef29c, { x: 0.84, y: 1.08, z: 1.9, shadeBottom: 0 });
      glowBatch.addSphere(0.12, 6, 4, 0xffe8a3, { x: 0, y: 7.35, z: 0.45, shadeBottom: 0 });

      const sailVerts = new Float32Array([
        0, 0.0, 0.0,   0, 4.95, 0.0,   0.18, 0.12, -2.75,
        0, 0.2, 0.1,   0, 4.55, 0.1,   -0.12, 0.1, 2.68,
      ]);
      const sGeom = new THREE.BufferGeometry();
      sGeom.setAttribute('position', new THREE.BufferAttribute(sailVerts, 3));
      sGeom.computeVertexNormals();
      const sColors = new Float32Array(6 * 3);
      this._color.setHex(0xfbf5e6);
      for (let i = 0; i < 6; i++) {
        sColors[i * 3] = this._color.r;
        sColors[i * 3 + 1] = this._color.g;
        sColors[i * 3 + 2] = this._color.b;
      }
      sGeom.setAttribute('color', new THREE.BufferAttribute(sColors, 3));
      sailGeomToDispose = sGeom;

      sailGroup = new THREE.Group();
      sailGroup.position.set(0, 1.98, 0.45);
      const sailMesh = new THREE.Mesh(sGeom, this.sailMaterial);
      sailMesh.castShadow = true;
      sailGroup.add(sailMesh);
    } else if (entity.classId === 'motor_yacht') {
      // Handcrafted 10.5m sleek Nordic flybridge motor yacht
      hullBatch.addBoatHull(3.15, 1.56, 10.3, hullColorHex, { y: 0.42 });
      hullBatch.addBoatHull(3.2, 0.26, 9.75, 0x163c59, { y: 0.12 });
      hullBatch.addBoatHull(3.22, 0.09, 9.95, 0xd9a838, { y: 0.34 });
      for (const pz of [-1.4, 0.0, 1.4]) {
        hullBatch.addBox(3.16, 0.22, 0.55, 0x1c3147, { y: 0.85, z: pz });
      }
      hullBatch.addBox(1.72, 0.16, 2.2, 0xf2e8d5, { y: 1.28, z: 2.95 });
      hullBatch.addBox(1.72, 0.12, 0.35, 0x204d73, { y: 1.38, z: 2.02 });
      hullBatch.addBox(0.06, 0.42, 0.06, 0xd8e0e8, { x: -1.15, y: 1.4, z: 2.6 });
      hullBatch.addBox(0.06, 0.42, 0.06, 0xd8e0e8, { x: 1.15, y: 1.4, z: 2.6 });
      hullBatch.addBox(2.45, 0.18, 1.25, 0xb88b5a, { y: 0.62, z: -5.35 });
      hullBatch.addBox(2.65, 0.18, 2.35, 0xc29768, { y: 1.25, z: -3.65 });
      hullBatch.addBox(2.15, 0.42, 0.45, 0xf7f5ef, { y: 1.52, z: -4.45 });
      hullBatch.addBox(0.45, 0.42, 1.45, 0xf7f5ef, { x: -0.92, y: 1.52, z: -3.72 });
      hullBatch.addBox(0.45, 0.42, 1.45, 0xf7f5ef, { x: 0.92, y: 1.52, z: -3.72 });
      hullBatch.addBox(0.9, 0.38, 0.65, 0x996e42, { y: 1.5, z: -3.65 });
      hullBatch.addBox(2.5, 1.16, 4.85, 0xf7f9fb, { y: 1.76, z: -0.35 });
      hullBatch.addBox(2.58, 0.66, 2.25, 0x192b3d, { y: 1.9, z: 1.05, rx: -0.22 });
      hullBatch.addBox(2.56, 0.56, 2.95, 0x1e344a, { y: 1.9, z: -0.95 });
      hullBatch.addBox(2.18, 0.24, 3.45, 0xeef3f7, { y: 2.46, z: -0.75 });
      hullBatch.addBox(1.88, 0.42, 0.55, 0x1b3045, { y: 2.74, z: 0.65, rx: -0.35 });
      hullBatch.addBox(1.45, 0.45, 0.65, 0xf7f9fb, { y: 2.75, z: 0.15 });
      hullBatch.addBox(0.45, 0.52, 0.45, 0x1e4b70, { x: -0.38, y: 2.82, z: -0.45 });
      hullBatch.addBox(0.45, 0.52, 0.45, 0x1e4b70, { x: 0.38, y: 2.82, z: -0.45 });
      hullBatch.addBox(2.28, 0.24, 0.48, 0xffffff, { y: 3.42, z: -1.65 });
      hullBatch.addBox(0.24, 0.98, 0.42, 0xffffff, { x: -1.0, y: 2.94, z: -1.65, rx: -0.18 });
      hullBatch.addBox(0.24, 0.98, 0.42, 0xffffff, { x: 1.0, y: 2.94, z: -1.65, rx: -0.18 });
      hullBatch.addSphere(0.26, 8, 6, 0xf7f9fb, { x: 0.42, y: 3.68, z: -1.65 });
      hullBatch.addCylinder(0.04, 0.05, 0.65, 6, 0xd8e0e8, { x: -0.42, y: 3.78, z: -1.65 });
      glowBatch.addBox(2.6, 0.24, 2.85, 0xffe099, { y: 1.56, z: -0.8, shadeBottom: 0 });
      glowBatch.addSphere(0.13, 6, 4, 0xff4c4c, { x: -1.26, y: 2.5, z: 0.45, shadeBottom: 0 });
      glowBatch.addSphere(0.13, 6, 4, 0x3ef29c, { x: 1.26, y: 2.5, z: 0.45, shadeBottom: 0 });
      glowBatch.addSphere(0.14, 6, 4, 0xfff0c2, { x: 0, y: 3.68, z: -1.65, shadeBottom: 0 });
    } else {
      // Handcrafted 9.5m Nordic Fishing Cutter
      hullBatch.addBoatHull(3.05, 1.66, 9.3, hullColorHex, { y: 0.48 });
      hullBatch.addBoatHull(3.16, 0.22, 9.36, 0x222930, { y: 1.12 });
      hullBatch.addBoatHull(3.08, 0.34, 9.1, 0xf4f2ec, { y: 1.4 });
      hullBatch.addBoatHull(2.74, 0.14, 8.2, 0x9e7d58, { y: 1.48 });
      hullBatch.addBox(2.35, 0.46, 2.15, hullColorHex, { y: 1.66, z: 2.7, rx: -0.12 });
      hullBatch.addBox(1.55, 0.36, 1.65, 0x6b533b, { y: 1.68, z: 0.65 });
      hullBatch.addBox(1.62, 0.08, 1.72, 0x455361, { y: 1.88, z: 0.65 });
      hullBatch.addBox(2.1, 1.82, 2.28, 0xf5f3ec, { y: 2.32, z: -1.45 });
      hullBatch.addBox(2.16, 0.56, 1.5, 0x1c3147, { y: 2.7, z: -1.2 });
      hullBatch.addBox(1.68, 0.58, 0.14, 0x1c3147, { y: 2.72, z: -0.32, rx: -0.14 });
      hullBatch.addBox(2.32, 0.2, 2.52, 0x3b4a59, { y: 3.28, z: -1.45 });
      hullBatch.addBox(2.15, 0.24, 0.06, 0xd8d4cc, { y: 3.48, z: -2.62 });
      hullBatch.addBox(0.06, 0.24, 2.2, 0xd8d4cc, { x: -1.08, y: 3.48, z: -1.52 });
      hullBatch.addBox(0.06, 0.24, 2.2, 0xd8d4cc, { x: 1.08, y: 3.48, z: -1.52 });
      hullBatch.addCylinder(0.2, 0.24, 1.15, 8, 0xc84630, { x: 0.58, y: 3.85, z: -2.1 });
      hullBatch.addCylinder(0.22, 0.22, 0.22, 8, 0x252d36, { x: 0.58, y: 4.35, z: -2.1 });
      hullBatch.addTorus(0.26, 0.075, 6, 10, 0xd93829, { x: 1.1, y: 2.15, z: -1.65, ry: Math.PI * 0.5 });
      hullBatch.addCylinder(0.08, 0.11, 2.15, 6, 0x455361, { y: 4.35, z: -1.1 });
      hullBatch.addBox(0.18, 2.5, 0.18, 0xe8a317, { x: -0.96, y: 2.55, z: -3.55, rz: -0.22 });
      hullBatch.addBox(0.18, 2.5, 0.18, 0xe8a317, { x: 0.96, y: 2.55, z: -3.55, rz: 0.22 });
      hullBatch.addBox(1.62, 0.2, 0.2, 0xe8a317, { x: 0, y: 3.68, z: -3.55 });
      hullBatch.addCylinder(0.42, 0.42, 1.25, 8, 0x2f5a78, { y: 1.92, z: -3.35, rz: Math.PI * 0.5 });
      hullBatch.addBox(0.75, 0.48, 0.62, 0x00a8c6, { x: -0.68, y: 1.76, z: 1.95 });
      hullBatch.addBox(0.75, 0.48, 0.62, 0xe86a17, { x: 0.58, y: 1.76, z: 1.85, ry: 0.16 });
      hullBatch.addBox(0.68, 0.44, 0.58, 0xf2ede4, { x: -0.05, y: 2.1, z: 0.72, ry: -0.1 });
      glowBatch.addBox(2.18, 0.34, 1.35, 0xffe099, { y: 2.66, z: -1.2, shadeBottom: 0 });
      glowBatch.addBox(1.52, 0.34, 0.16, 0xffe099, { y: 2.68, z: -0.3, shadeBottom: 0 });
      glowBatch.addSphere(0.13, 6, 4, 0xfff0c2, { x: 0, y: 5.48, z: -1.1, shadeBottom: 0 });
    }

    const group = new THREE.Group();
    group.name = `vessel_${entity.id}`;

    const hullGeom = hullBatch.build();
    const hullMesh = new THREE.Mesh(hullGeom, this.hullMaterial);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    group.add(hullMesh);

    const glowGeom = glowBatch.build();
    const emissiveMesh = new THREE.Mesh(glowGeom, this.navGlowMaterial);
    group.add(emissiveMesh);

    if (sailGroup) {
      group.add(sailGroup);
    }

    // Continuous UV-animated V-wake ribbon attached directly at vessel stern waterline
    const wakeMesh = new THREE.Mesh(this.wakeGeoms[entity.classId], this.wakeRibbonMaterial);
    const sternZ =
      entity.classId === 'motor_yacht' ? -4.8 : entity.classId === 'fishing_cutter' ? -4.2 : -3.4;
    wakeMesh.position.set(0, 0.08, sternZ);
    wakeMesh.renderOrder = 1;
    wakeMesh.visible = false;
    group.add(wakeMesh);

    // Golden triangular nautical masthead pennant for prioritized vessels
    const priorityMarker = new THREE.Mesh(this.priorityGeom, this.priorityMaterial);
    priorityMarker.visible = entity.priority;
    if (entity.classId === 'sailboat') {
      priorityMarker.position.set(0, 7.02, 0.45);
    } else if (entity.classId === 'motor_yacht') {
      priorityMarker.position.set(-0.42, 3.92, -1.65);
    } else {
      priorityMarker.position.set(0, 5.18, -1.1);
    }
    group.add(priorityMarker);

    // Generous touch-friendly invisible pick box for effortless iPad tapping
    const pickGeom = new THREE.BoxGeometry(4.8, 5.4, def.visualLengthM + 2.4);
    const pickMesh = new THREE.Mesh(pickGeom, this.pickMaterial);
    pickMesh.position.set(0, 2.4, 0);
    pickMesh.userData = { pickKind: 'vessel', pickId: entity.id };
    group.add(pickMesh);

    return {
      id: entity.id,
      classId: entity.classId,
      colorIndex: entity.colorIndex,
      group,
      hullMesh,
      emissiveMesh,
      sailGroup,
      priorityMarker,
      wakeMesh,
      pickMesh,
      currentYaw: Math.PI,
      initialized: false,
      lastPhase: null,
      phaseCurve: null,
      wasBerthed: false,
      sailOpenFactor: entity.phase === 'working' ? 0.14 : 1.0,
      speedFactor: 0,
      worldPos: new THREE.Vector3(),
      dispose: () => {
        hullGeom.dispose();
        glowGeom.dispose();
        pickGeom.dispose();
        sailGeomToDispose?.dispose();
      },
    };
  }

  public dispose(): void {
    for (const visual of this.vessels.values()) {
      this.group.remove(visual.group);
      visual.dispose();
    }
    this.vessels.clear();
    this.pickableMeshes.length = 0;

    this.wakeGeoms.sailboat.dispose();
    this.wakeGeoms.motor_yacht.dispose();
    this.wakeGeoms.fishing_cutter.dispose();
    this.wakeRibbonMaterial.dispose();

    this.shadowGeom.dispose();
    this.shadowMat.dispose();
    this.vanGeom.dispose();
    this.gullGeom.dispose();
    this.gullMat.dispose();
    this.strollerGeom.dispose();
    this.priorityGeom.dispose();
    this.hullMaterial.dispose();
    this.sailMaterial.dispose();
    this.navGlowMaterial.dispose();
    this.priorityMaterial.dispose();
    this.pickMaterial.dispose();

    this.group.parent?.remove(this.group);
  }
}
