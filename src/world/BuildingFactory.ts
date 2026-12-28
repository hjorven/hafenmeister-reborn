import * as THREE from 'three';
import { getVisualTier } from '../data/buildings';
import { GeometryBatcher } from './GeometryBatcher';

export interface BuiltStructure {
  defId: string;
  tier: 1 | 2 | 3;
  group: THREE.Group;
  opaqueMesh: THREE.Mesh;
  emissiveMesh: THREE.Mesh | null;
  animatedPart: THREE.Object3D | null;
  animatedKind: 'radar' | 'crane' | 'beacon' | 'none';
  dispose: () => void;
}

// Curated Hanseatic & Modern Nordic Architectural Diorama Palette
const PAL = {
  brick: 0xb85d43,
  brickDark: 0x994a34,
  limestone: 0xd8d4cc,
  whitewash: 0xf1eee8,
  timber: 0x8c6f52,
  timberDark: 0x6b523b,
  teak: 0xa47a52,
  terracotta: 0xc45c3e,
  slateRoof: 0x455361,
  steel: 0x5c6b78,
  steelLight: 0xb9c5cf,
  concrete: 0xc8c5be,
  asphalt: 0x4b535c,
  glass: 0x6ba2bd,
  warmLight: 0xffe099,
  cyanGlow: 0x4cd7eb,
  fuelOrange: 0xe86a17,
  chandleryBlue: 0x1f5e9c,
  bistroRed: 0xd93829,
  gateGreen: 0x2fa37c,
  beaconGold: 0xf2b705,
  buoyRed: 0xc93b2b,
  buoyGreen: 0x268a5c,
  foliage: 0x427351,
  solarBlue: 0x25486e,
};

/**
 * Architectural PBR diorama factory for all 9 Stage 1 buildings across
 * Tier 1 (Lv 1-9), Tier 2 (Lv 10-24), and Tier 3 (Lv 25+), plus cached
 * placement ghosts, animated Synergy Arcs, and instanced 3D status beacons.
 */
export class BuildingFactory {
  public readonly matteMaterial: THREE.MeshStandardMaterial;
  public readonly disabledMaterial: THREE.MeshStandardMaterial;
  public readonly emissiveMaterial: THREE.MeshStandardMaterial;
  public readonly ghostValidMaterial: THREE.MeshStandardMaterial;
  public readonly ghostSynergyMaterial: THREE.MeshStandardMaterial;
  public readonly ghostInvalidMaterial: THREE.MeshStandardMaterial;

  private readonly ghostGeomCache = new Map<string, THREE.BufferGeometry>();

  constructor() {
    this.matteMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.08,
    });

    this.disabledMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0x8c97a1,
      roughness: 0.9,
      metalness: 0.02,
    });

    this.emissiveMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0xffffff,
      emissiveIntensity: 0.14,
      roughness: 0.24,
      metalness: 0.18,
    });

    this.ghostValidMaterial = new THREE.MeshStandardMaterial({
      color: 0x2fa37c,
      emissive: 0x2fa37c,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.58,
      roughness: 0.4,
      depthWrite: false,
    });

    this.ghostSynergyMaterial = new THREE.MeshStandardMaterial({
      color: 0xf2b705,
      emissive: 0xf2b705,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.66,
      roughness: 0.35,
      depthWrite: false,
    });

    this.ghostInvalidMaterial = new THREE.MeshStandardMaterial({
      color: 0xd94848,
      emissive: 0xd94848,
      emissiveIntensity: 0.32,
      transparent: true,
      opacity: 0.48,
      roughness: 0.5,
      depthWrite: false,
    });
  }

  public setNightFactor(nightFactor: number): void {
    this.emissiveMaterial.emissiveIntensity = 0.12 + nightFactor * 1.45;
  }

  public createBuilding(defId: string, level: number): BuiltStructure {
    const tier = getVisualTier(level);
    const opaque = new GeometryBatcher();
    const glow = new GeometryBatcher();
    let animatedPart: THREE.Object3D | null = null;
    let animatedKind: BuiltStructure['animatedKind'] = 'none';

    switch (defId) {
      case 'marina_beacons':
        this.buildMarinaBeacons(opaque, glow, tier);
        if (tier >= 2) {
          animatedPart = this.createBeaconSpinner(tier);
          animatedKind = 'beacon';
        }
        break;
      case 'harbormaster_office':
        this.buildHarbormasterOffice(opaque, glow, tier);
        if (tier === 3) {
          animatedPart = this.createRadarSpinner();
          animatedKind = 'radar';
        }
        break;
      case 'timber_pier':
        this.buildTimberPier(opaque, glow, tier);
        break;
      case 'fuel_pontoon':
        this.buildFuelPontoon(opaque, glow, tier);
        break;
      case 'seafood_shed':
        this.buildSeafoodShed(opaque, glow, tier);
        break;
      case 'seaside_bistro':
        this.buildSeasideBistro(opaque, glow, tier);
        break;
      case 'chandlery_workshop':
        this.buildChandleryWorkshop(opaque, glow, tier);
        if (tier >= 2) {
          animatedPart = this.createJibCranePart(tier);
          animatedKind = 'crane';
        }
        break;
      case 'coastal_gate':
        this.buildCoastalGate(opaque, glow, tier);
        break;
      case 'marina_parking':
        this.buildMarinaParking(opaque, glow, tier);
        break;
      default:
        opaque.addBox(6, 3.5, 6, PAL.limestone, { y: 1.75 });
        break;
    }

    const group = new THREE.Group();
    group.name = `building_${defId}_t${tier}`;

    const opaqueGeom = opaque.build();
    const opaqueMesh = new THREE.Mesh(opaqueGeom, this.matteMaterial);
    opaqueMesh.castShadow = true;
    opaqueMesh.receiveShadow = true;
    group.add(opaqueMesh);

    let emissiveMesh: THREE.Mesh | null = null;
    let emissiveGeom: THREE.BufferGeometry | null = null;
    if (!glow.isEmpty()) {
      emissiveGeom = glow.build();
      emissiveMesh = new THREE.Mesh(emissiveGeom, this.emissiveMaterial);
      group.add(emissiveMesh);
    }

    if (animatedPart) {
      group.add(animatedPart);
    }

    return {
      defId,
      tier,
      group,
      opaqueMesh,
      emissiveMesh,
      animatedPart,
      animatedKind,
      dispose: () => {
        opaqueGeom.dispose();
        emissiveGeom?.dispose();
        if (animatedPart) {
          animatedPart.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry.dispose();
            }
          });
        }
      },
    };
  }

  public getGhostGeometry(defId: string): THREE.BufferGeometry {
    const existing = this.ghostGeomCache.get(defId);
    if (existing) return existing;

    const batch = new GeometryBatcher();
    const dummyGlow = new GeometryBatcher();
    switch (defId) {
      case 'marina_beacons':
        this.buildMarinaBeacons(batch, dummyGlow, 1);
        break;
      case 'harbormaster_office':
        this.buildHarbormasterOffice(batch, dummyGlow, 1);
        break;
      case 'timber_pier':
        this.buildTimberPier(batch, dummyGlow, 1);
        break;
      case 'fuel_pontoon':
        this.buildFuelPontoon(batch, dummyGlow, 1);
        break;
      case 'seafood_shed':
        this.buildSeafoodShed(batch, dummyGlow, 1);
        break;
      case 'seaside_bistro':
        this.buildSeasideBistro(batch, dummyGlow, 1);
        break;
      case 'chandlery_workshop':
        this.buildChandleryWorkshop(batch, dummyGlow, 1);
        break;
      case 'coastal_gate':
        this.buildCoastalGate(batch, dummyGlow, 1);
        break;
      case 'marina_parking':
        this.buildMarinaParking(batch, dummyGlow, 1);
        break;
      default:
        batch.addBox(6, 3.5, 6, 0xffffff, { y: 1.75 });
        break;
    }
    const geom = batch.build();
    this.ghostGeomCache.set(defId, geom);
    return geom;
  }

  // ---------------------------------------------------------------------------
  // 1. MARINA BEACONS (WATER_BASIN at [0, 0, 38])
  // Authentic IALA green starboard conical buoy & red port can buoy with white collars!
  // ---------------------------------------------------------------------------
  private buildMarinaBeacons(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Port (red) flat-top can buoy with crisp white floating waterline collar
    const addPortCanBuoy = (x: number, z: number, scale: number) => {
      b.addCylinder(1.22 * scale, 1.32 * scale, 0.34 * scale, 12, PAL.whitewash, { x, y: 0.14 * scale, z });
      b.addCylinder(1.02 * scale, 1.12 * scale, 0.72 * scale, 12, PAL.buoyRed, { x, y: 0.62 * scale, z });
      // Cylindrical red can daymark & steel collar
      b.addCylinder(0.54 * scale, 0.64 * scale, 1.25 * scale, 10, PAL.buoyRed, { x, y: 1.52 * scale, z });
      b.addCylinder(0.62 * scale, 0.62 * scale, 0.14 * scale, 10, PAL.whitewash, { x, y: 2.18 * scale, z });
      b.addCylinder(0.32 * scale, 0.32 * scale, 0.45 * scale, 8, PAL.buoyRed, { x, y: 2.48 * scale, z });
      g.addSphere(0.18 * scale, 8, 6, 0xff5a4a, { x, y: 2.82 * scale, z, shadeBottom: 0 });
    };

    // Starboard (green) pointed conical nun buoy with crisp white floating waterline collar
    const addStarboardConicalBuoy = (x: number, z: number, scale: number) => {
      b.addCylinder(1.22 * scale, 1.32 * scale, 0.34 * scale, 12, PAL.whitewash, { x, y: 0.14 * scale, z });
      b.addCylinder(1.02 * scale, 1.12 * scale, 0.72 * scale, 12, PAL.buoyGreen, { x, y: 0.62 * scale, z });
      // Tapered green conical body & white collar band
      b.addCone(0.92 * scale, 1.55 * scale, 12, PAL.buoyGreen, { x, y: 1.72 * scale, z });
      b.addCylinder(0.46 * scale, 0.56 * scale, 0.18 * scale, 10, PAL.whitewash, { x, y: 1.72 * scale, z });
      b.addCone(0.32 * scale, 0.48 * scale, 8, PAL.buoyGreen, { x, y: 2.66 * scale, z });
      g.addSphere(0.18 * scale, 8, 6, 0x3ef29c, { x, y: 2.98 * scale, z, shadeBottom: 0 });
    };

    const buoyScale = tier === 1 ? 1.05 : 1.16;
    addPortCanBuoy(-6.4, 0, buoyScale);
    addStarboardConicalBuoy(6.4, 0, buoyScale);

    if (tier === 1) {
      // Authentic red-and-white safe-water fairway pillar buoy in center (never a yellow box!)
      b.addCylinder(0.95, 1.05, 0.3, 10, PAL.whitewash, { y: 0.12 });
      b.addCylinder(0.75, 0.85, 0.55, 10, PAL.buoyRed, { y: 0.52 });
      b.addCylinder(0.22, 0.32, 1.45, 8, PAL.whitewash, { y: 1.45 });
      b.addCylinder(0.28, 0.28, 0.38, 8, PAL.buoyRed, { y: 1.55 });
      b.addSphere(0.26, 8, 6, PAL.buoyRed, { y: 2.35 });
      g.addSphere(0.15, 8, 6, PAL.warmLight, { y: 2.72, shadeBottom: 0 });
    } else if (tier === 2) {
      // Nautical red/white striped concrete-caisson solar fairway beacon tower
      b.addCylinder(2.1, 2.5, 1.6, 10, PAL.concrete, { y: 0.6 });
      b.addCylinder(1.8, 1.9, 0.24, 10, PAL.whitewash, { y: 1.5 });
      b.addCylinder(0.72, 0.88, 1.6, 10, PAL.whitewash, { y: 2.4 });
      b.addCylinder(0.62, 0.72, 1.4, 10, PAL.buoyRed, { y: 3.9 });
      b.addCylinder(0.54, 0.62, 1.3, 10, PAL.whitewash, { y: 5.25 });
      // Angled solar panel wing & steel service gallery
      b.addBox(1.8, 0.1, 1.15, PAL.solarBlue, { x: 0.92, y: 4.5, z: 0, rz: -0.45 });
      b.addCylinder(1.02, 0.95, 0.24, 10, PAL.steel, { y: 5.95 });
      g.addCylinder(0.38, 0.38, 0.6, 10, PAL.warmLight, { y: 6.42, shadeBottom: 0 });
      b.addCone(0.62, 0.52, 10, PAL.buoyRed, { y: 7.0 });
    } else {
      // Tier 3: Architectural marine AIS & radar tripod beacon on octagonal granite plinth
      b.addCylinder(2.8, 3.3, 1.9, 8, PAL.limestone, { y: 0.75 });
      b.addCylinder(2.3, 2.3, 0.3, 8, PAL.steel, { y: 1.85 });
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        b.addBox(0.3, 6.2, 0.3, PAL.whitewash, {
          x: Math.cos(a) * 1.05,
          y: 4.7,
          z: Math.sin(a) * 1.05,
          rx: Math.sin(a) * 0.18,
          rz: -Math.cos(a) * 0.18,
        });
      }
      b.addCylinder(1.25, 1.05, 1.1, 10, PAL.steel, { y: 7.6 });
      b.addCylinder(1.45, 1.45, 0.22, 10, PAL.whitewash, { y: 8.2 });
      g.addCylinder(0.72, 0.72, 0.82, 10, PAL.cyanGlow, { y: 8.7, shadeBottom: 0 });
      b.addCone(0.95, 0.7, 10, PAL.buoyRed, { y: 9.42 });
      addPortCanBuoy(-5.5, -5.2, 0.82);
      addStarboardConicalBuoy(5.5, -5.2, 0.82);
    }
  }

  private createBeaconSpinner(tier: 1 | 2 | 3): THREE.Object3D {
    const group = new THREE.Group();
    const y = tier === 3 ? 8.75 : 6.45;
    group.position.set(0, y, 0);
    const b = new GeometryBatcher();
    b.addBox(2.0, 0.16, 0.22, PAL.whitewash, { shadeBottom: 0 });
    const mesh = new THREE.Mesh(b.build(), this.matteMaterial);
    group.add(mesh);
    return group;
  }

  // ---------------------------------------------------------------------------
  // 2. HARBORMASTER OFFICE (LAND_YARD)
  // Hanseatic brick with white corner quoins, dormer window, brick chimney & flagpole!
  // ---------------------------------------------------------------------------
  private buildHarbormasterOffice(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Limestone architectural plinth sunk cleanly down to localY=-0.35 (zero floating gaps!)
    b.addBox(9.8, 0.71, 8.8, PAL.limestone, { y: 0.005 });

    const addQuoins = (w: number, h: number, d: number, yCenter: number, zCenter: number) => {
      const hw = w * 0.5 + 0.04;
      const hd = d * 0.5 + 0.04;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          b.addBox(0.34, h, 0.34, PAL.whitewash, { x: sx * hw, y: yCenter, z: zCenter + sz * hd });
        }
      }
    };

    if (tier === 1) {
      // Handcrafted Hanseatic brick cottage with white corner quoins, dormer & chimney
      b.addBox(7.2, 3.2, 5.4, PAL.brick, { y: 1.96, z: -0.4 });
      addQuoins(7.2, 3.2, 5.4, 1.96, -0.4);
      // White gable eaves cornice & terracotta pitched roof
      b.addBox(7.6, 0.18, 5.8, PAL.whitewash, { y: 3.55, z: -0.4 });
      b.addGableRoof(7.8, 2.25, 6.0, PAL.terracotta, { y: 3.62, z: -0.4 });
      // White gable verge trim on east/west ends
      b.addBox(0.16, 0.22, 6.1, PAL.whitewash, { x: -3.88, y: 3.66, z: -0.4 });
      b.addBox(0.16, 0.22, 6.1, PAL.whitewash, { x: 3.88, y: 3.66, z: -0.4 });
      // Rooftop dormer window facing seaward (+Z)
      b.addBox(1.85, 1.15, 1.45, PAL.whitewash, { x: 0, y: 4.55, z: 1.35 });
      b.addGableRoof(2.05, 0.65, 1.65, PAL.terracotta, { x: 0, y: 5.12, z: 1.35 });
      g.addBox(1.15, 0.72, 0.12, PAL.warmLight, { x: 0, y: 4.52, z: 2.1, shadeBottom: 0 });
      // Brick chimney with terracotta flue pot
      b.addBox(0.82, 2.1, 0.82, PAL.brickDark, { x: -2.4, y: 5.35, z: -1.45 });
      b.addBox(0.96, 0.16, 0.96, PAL.whitewash, { x: -2.4, y: 6.42, z: -1.45 });
      b.addCylinder(0.16, 0.2, 0.42, 6, PAL.terracotta, { x: -2.4, y: 6.68, z: -1.45 });
      // Wooden entry porch facing sea (+Z)
      b.addBox(3.5, 0.36, 1.9, PAL.timber, { y: 0.52, z: 3.15 });
      b.addBox(3.75, 0.18, 2.0, PAL.terracotta, { y: 2.66, z: 3.08, rx: 0.18 });
      b.addBox(0.16, 2.12, 0.16, PAL.whitewash, { x: -1.55, y: 1.58, z: 3.75 });
      b.addBox(0.16, 2.12, 0.16, PAL.whitewash, { x: 1.55, y: 1.58, z: 3.75 });
      // Framed white window sills + glowing warm panes + navy front door
      for (const wx of [-2.15, 2.15]) {
        b.addBox(1.44, 1.24, 0.14, PAL.whitewash, { x: wx, y: 2.1, z: 2.31 });
        g.addBox(1.14, 0.96, 0.16, PAL.warmLight, { x: wx, y: 2.1, z: 2.34, shadeBottom: 0 });
      }
      b.addBox(1.15, 1.92, 0.14, PAL.whitewash, { x: 0, y: 1.48, z: 2.31 });
      b.addBox(0.92, 1.78, 0.16, PAL.chandleryBlue, { x: 0, y: 1.42, z: 2.34 });
      // Maritime flagpole with fluttering harbor pennant
      b.addCylinder(0.06, 0.095, 6.4, 6, PAL.whitewash, { x: 4.15, y: 3.4, z: 3.15 });
      b.addBox(1.35, 0.62, 0.06, PAL.chandleryBlue, { x: 4.82, y: 5.95, z: 3.15 });
      b.addBox(1.35, 0.2, 0.07, PAL.whitewash, { x: 4.82, y: 5.95, z: 3.15 });
    } else if (tier === 2) {
      // Two-story Hanseatic brick & whitewashed harbor office with corner quoins & glass lookout cupola
      b.addBox(8.2, 2.8, 6.2, PAL.brick, { y: 1.75, z: -0.3 });
      addQuoins(8.2, 2.8, 6.2, 1.75, -0.3);
      b.addBox(8.55, 0.26, 6.55, PAL.limestone, { y: 3.26, z: -0.3 });
      b.addBox(7.8, 2.45, 5.8, PAL.whitewash, { y: 4.58, z: -0.3 });
      b.addGableRoof(8.4, 2.15, 6.4, PAL.terracotta, { y: 5.8, z: -0.3 });
      // Brick chimney
      b.addBox(0.8, 1.9, 0.8, PAL.brickDark, { x: -2.8, y: 7.2, z: -1.6 });
      // Rooftop glass lookout cupola
      b.addBox(3.05, 1.92, 3.05, PAL.whitewash, { y: 7.45, z: 0.45 });
      g.addBox(2.55, 1.15, 3.16, PAL.warmLight, { y: 7.55, z: 0.45, shadeBottom: 0 });
      g.addBox(3.16, 1.15, 2.55, PAL.warmLight, { y: 7.55, z: 0.45, shadeBottom: 0 });
      b.addCone(2.45, 1.25, 4, PAL.slateRoof, { y: 9.0, z: 0.45, ry: Math.PI * 0.25 });
      for (const wx of [-2.5, 0, 2.5]) {
        b.addBox(1.5, 1.22, 0.12, PAL.whitewash, { x: wx, y: 2.0, z: 2.81 });
        g.addBox(1.24, 0.96, 0.14, PAL.warmLight, { x: wx, y: 2.0, z: 2.84, shadeBottom: 0 });
        g.addBox(1.28, 0.98, 0.14, PAL.warmLight, { x: wx, y: 4.6, z: 2.63, shadeBottom: 0 });
      }
      b.addCylinder(0.07, 0.1, 7.4, 6, PAL.whitewash, { x: 4.25, y: 3.9, z: 3.2 });
      b.addBox(1.4, 0.65, 0.06, PAL.bistroRed, { x: 4.95, y: 6.9, z: 3.2 });
    } else {
      // Tier 3: Architectural Glass-and-Brick Port Authority Tower with cantilevered control bridge
      b.addBox(9.0, 3.2, 6.8, PAL.brick, { y: 1.95, z: -0.4 });
      addQuoins(9.0, 3.2, 6.8, 1.95, -0.4);
      b.addBox(9.35, 0.28, 7.15, PAL.limestone, { y: 3.65, z: -0.4 });
      b.addBox(8.4, 2.9, 6.2, PAL.limestone, { y: 5.2, z: -0.4 });
      g.addBox(7.8, 1.8, 6.32, PAL.warmLight, { y: 5.2, z: -0.4, shadeBottom: 0 });
      for (let fx = -3.4; fx <= 3.4; fx += 1.7) {
        b.addBox(0.24, 2.7, 6.5, PAL.brickDark, { x: fx, y: 5.2, z: -0.4 });
      }
      b.addBox(6.2, 0.35, 5.4, PAL.slateRoof, { y: 6.85, z: 0.6 });
      b.addBox(5.2, 2.2, 4.4, PAL.slateRoof, { y: 8.1, z: 0.6 });
      g.addBox(5.32, 1.35, 3.8, PAL.cyanGlow, { y: 8.2, z: 0.6, shadeBottom: 0 });
      g.addBox(4.6, 1.35, 4.52, PAL.cyanGlow, { y: 8.2, z: 0.6, shadeBottom: 0 });
      b.addBox(6.4, 0.32, 5.6, PAL.whitewash, { y: 9.35, z: 0.6 });
      b.addCylinder(0.45, 0.65, 0.85, 8, PAL.steel, { y: 9.9, z: 0.6 });
      g.addBox(6.8, 1.5, 0.14, PAL.warmLight, { y: 1.9, z: 3.02, shadeBottom: 0 });
    }
  }

  private createRadarSpinner(): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(0, 10.45, 0.6);
    const b = new GeometryBatcher();
    b.addCylinder(0.18, 0.22, 0.35, 8, PAL.steel, { y: 0 });
    b.addBox(2.8, 0.22, 0.38, PAL.whitewash, { y: 0.22 });
    b.addBox(0.35, 0.26, 0.42, PAL.bistroRed, { x: 1.25, y: 0.22 });
    b.addBox(0.35, 0.26, 0.42, PAL.bistroRed, { x: -1.25, y: 0.22 });
    group.add(new THREE.Mesh(b.build(), this.matteMaterial));
    return group;
  }

  // ---------------------------------------------------------------------------
  // 3. TIMBER PIER (WATER_BERTH — leaves center slip localX=0, localZ=+3.5 clear!)
  // Flush quay-wall apron, inclined timber gangway with handrails, deep pilings (Y=-2.5) & lifebuoy!
  // ---------------------------------------------------------------------------
  private buildTimberPier(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    const deckCol = tier === 1 ? PAL.timber : tier === 2 ? PAL.limestone : PAL.teak;
    const ribCol = tier === 1 ? PAL.timberDark : tier === 2 ? 0xb5b1a8 : PAL.timberDark;
    const railCol = tier === 1 ? PAL.timberDark : tier === 2 ? PAL.steel : PAL.whitewash;

    // Solid quay-head connector deck tucked solidly into the quay coping wall (localZ = -7.5..-4.2)
    b.addBox(11.6, 0.42, 3.4, deckCol, { y: 1.15, z: -5.85 });
    // Concrete abutment wall seating flush against quay coping
    b.addBox(11.6, 3.6, 1.2, PAL.concrete, { y: -0.25, z: -7.1 });

    // Sturdy inclined timber gangway ramp connecting flush from boardwalk (Y=2.05, localZ=-7.6)
    // down onto the pier deck (Y=1.15, localZ=-4.2) with twin handrails & stanchion posts!
    const rampX = -3.8;
    b.addBox(2.4, 0.2, 3.65, PAL.timber, { x: rampX, y: 1.62, z: -5.9, rx: 0.255 });
    for (const side of [-1.12, 1.12]) {
      // Inclined top handrail & mid-rail
      b.addBox(0.1, 0.1, 3.65, railCol, { x: rampX + side, y: 2.52, z: -5.9, rx: 0.255 });
      b.addBox(0.08, 0.08, 3.65, railCol, { x: rampX + side, y: 2.08, z: -5.9, rx: 0.255 });
      // Vertical handrail posts at quay head, mid-ramp & pier landing
      b.addBox(0.11, 1.0, 0.11, railCol, { x: rampX + side, y: 2.52, z: -7.45 });
      b.addBox(0.11, 1.0, 0.11, railCol, { x: rampX + side, y: 2.08, z: -5.9 });
      b.addBox(0.11, 1.0, 0.11, railCol, { x: rampX + side, y: 1.65, z: -4.35 });
    }

    // Primary West Finger Jetty (localX = -4.2, extends from localZ = -4.4 to +6.4)
    b.addBox(2.45, 0.36, 11.0, deckCol, { x: -4.2, y: 1.08, z: 1.0 });
    // Secondary East Finger Jetty (localX = +4.4)
    const eastLen = tier === 1 ? 8.8 : 10.6;
    const eastZ = tier === 1 ? -0.1 : 0.8;
    b.addBox(1.85, 0.34, eastLen, deckCol, { x: 4.4, y: 1.08, z: eastZ });

    // Planked deck cross-ribbing along both fingers for crisp diorama texture
    for (let pz = -4.0; pz <= 6.1; pz += 1.45) {
      b.addBox(2.48, 0.05, 0.14, ribCol, { x: -4.2, y: 1.28, z: pz });
    }
    for (let pz = -4.0; pz <= eastZ + eastLen * 0.46; pz += 1.55) {
      b.addBox(1.88, 0.05, 0.14, ribCol, { x: 4.4, y: 1.27, z: pz });
    }

    // Weathered wooden mooring dolphins anchored solidly down to Y=-2.5 (top at Y=2.2)
    const pilingCoords: Array<[number, number]> = [
      [-5.3, -4.4], [-3.1, -4.4], [-5.3, 0.8], [-3.1, 0.8], [-5.3, 6.2], [-3.1, 6.2],
      [3.55, -4.4], [5.25, -4.4], [3.55, 2.6], [5.25, 2.6],
    ];
    for (const [px, pz] of pilingCoords) {
      b.addCylinder(0.24, 0.28, 4.7, 8, PAL.timberDark, { x: px, y: -0.15, z: pz });
      b.addCylinder(0.25, 0.25, 0.22, 8, PAL.whitewash, { x: px, y: 2.22, z: pz });
    }

    // Dark cast-iron mooring cleats / bollards along slip inner edge
    for (const cz of [-2.0, 1.8, 5.2]) {
      b.addCylinder(0.14, 0.18, 0.34, 8, 0x252d36, { x: -3.2, y: 1.42, z: cz });
      b.addBox(0.52, 0.1, 0.16, 0x252d36, { x: -3.2, y: 1.6, z: cz });
    }

    // Red-and-white lifebuoy ring mounted on pier-head safety post!
    b.addCylinder(0.08, 0.09, 1.55, 6, PAL.whitewash, { x: -4.85, y: 2.0, z: 5.9 });
    b.addTorus(0.36, 0.11, 8, 12, PAL.bistroRed, { x: -4.85, y: 2.38, z: 6.02 });
    b.addBox(0.18, 0.22, 0.24, PAL.whitewash, { x: -4.85, y: 2.72, z: 6.02 });
    b.addBox(0.18, 0.22, 0.24, PAL.whitewash, { x: -4.85, y: 2.02, z: 6.02 });

    if (tier === 1) {
      // Dockside nautical storage locker on east quay apron
      b.addBox(1.5, 0.72, 0.8, PAL.whitewash, { x: 3.6, y: 1.72, z: -5.4 });
      b.addBox(1.58, 0.12, 0.88, PAL.chandleryBlue, { x: 3.6, y: 2.1, z: -5.4 });
    } else if (tier === 2) {
      // Concrete pontoon fenders + crisp blue shore-power pedestals with subtle glowing tops
      b.addBox(0.28, 0.34, 10.8, 0x2b323a, { x: -2.92, y: 1.02, z: 1.0 });
      b.addBox(0.28, 0.34, 10.4, 0x2b323a, { x: 3.42, y: 1.02, z: 0.8 });
      for (const pz of [-2.2, 1.6, 4.8]) {
        b.addBox(0.42, 1.05, 0.42, PAL.chandleryBlue, { x: -4.6, y: 1.75, z: pz });
        g.addBox(0.34, 0.2, 0.34, PAL.cyanGlow, { x: -4.6, y: 2.35, z: pz, shadeBottom: 0 });
      }
      b.addBox(0.42, 1.05, 0.42, PAL.chandleryBlue, { x: 4.6, y: 1.75, z: 3.5 });
      g.addBox(0.34, 0.2, 0.34, PAL.cyanGlow, { x: 4.6, y: 2.35, z: 3.5, shadeBottom: 0 });
    } else {
      // Tier 3: Luxury Teak Pier with quay-head entrance arch & warm pier lanterns
      b.addBox(0.26, 0.36, 11.0, 0x29323d, { x: -2.92, y: 1.02, z: 1.0 });
      b.addBox(0.26, 0.36, 10.6, 0x29323d, { x: 3.42, y: 1.02, z: 0.8 });
      for (const cx of [-5.2, -2.2, 2.6, 5.2]) {
        b.addCylinder(0.14, 0.16, 2.9, 6, PAL.whitewash, { x: cx, y: 2.8, z: -5.3 });
      }
      b.addBox(11.4, 0.24, 2.8, PAL.whitewash, { y: 4.28, z: -5.3 });
      b.addBox(10.8, 0.14, 2.3, PAL.beaconGold, { y: 4.45, z: -5.3 });
      for (const pz of [-2.0, 1.8, 5.2]) {
        b.addCylinder(0.16, 0.2, 1.15, 8, PAL.steel, { x: -4.65, y: 1.8, z: pz });
        g.addCylinder(0.18, 0.18, 0.35, 8, PAL.warmLight, { x: -4.65, y: 2.5, z: pz, shadeBottom: 0 });
      }
      for (const pz of [-1.2, 4.2]) {
        b.addCylinder(0.16, 0.2, 1.15, 8, PAL.steel, { x: 4.65, y: 1.8, z: pz });
        g.addCylinder(0.18, 0.18, 0.35, 8, PAL.warmLight, { x: 4.65, y: 2.5, z: pz, shadeBottom: 0 });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. FUEL PONTOON (WATER_BERTH — West-side bunkering finger leaving slip localX=0, localZ=+3.5 100% clear!)
  // Flush gangway with handrails from boardwalk, red rubber fenders, twin dispensers with hoses, canopy & booth!
  // ---------------------------------------------------------------------------
  private buildFuelPontoon(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    const deckCol = tier === 1 ? PAL.teak : PAL.concrete;
    const dockX = -4.2;
    const dockW = 3.4;
    const dockLen = 10.6;
    const dockZ = 0.9;

    // Quay-head concrete abutment & apron tucked solidly into quay coping (localZ = -7.5..-4.2)
    b.addBox(11.0, 0.4, 3.3, deckCol, { y: 1.15, z: -5.85 });
    b.addBox(11.0, 3.6, 1.2, PAL.concrete, { y: -0.25, z: -7.1 });

    // Sturdy inclined gangway ramp with side handrails flush from boardwalk (Y=2.05, localZ=-7.6) down to pontoon (Y=1.15, localZ=-4.2)
    b.addBox(2.4, 0.2, 3.65, PAL.steelLight, { x: dockX, y: 1.62, z: -5.9, rx: 0.255 });
    for (const side of [-1.12, 1.12]) {
      b.addBox(0.1, 0.1, 3.65, PAL.steel, { x: dockX + side, y: 2.52, z: -5.9, rx: 0.255 });
      b.addBox(0.1, 1.0, 0.1, PAL.steel, { x: dockX + side, y: 2.52, z: -7.45 });
      b.addBox(0.1, 1.0, 0.1, PAL.steel, { x: dockX + side, y: 2.08, z: -5.9 });
      b.addBox(0.1, 1.0, 0.1, PAL.steel, { x: dockX + side, y: 1.65, z: -4.35 });
    }

    // Floating bunkering pontoon hull along West side (localX = -4.2) + deep anchor pilings down to Y=-2.5
    b.addBox(dockW, 1.15, dockLen, 0x3b444d, { x: dockX, y: 0.42, z: dockZ });
    b.addBox(dockW - 0.18, 0.24, dockLen - 0.18, deckCol, { x: dockX, y: 1.08, z: dockZ });
    // Signature red rubber marine fenders facing the bunkering slip (+X side) & tip
    b.addBox(0.32, 0.34, dockLen + 0.15, PAL.bistroRed, { x: dockX + dockW * 0.5 + 0.08, y: 0.82, z: dockZ });
    b.addBox(dockW + 0.3, 0.34, 0.32, PAL.bistroRed, { x: dockX, y: 0.82, z: dockZ + dockLen * 0.5 + 0.08 });
    // Stabilizer East finger on +X side (+4.4)
    b.addBox(1.5, 0.34, 8.8, deckCol, { x: 4.4, y: 1.06, z: -0.1 });
    for (const [px, pz] of [
      [-5.9, -4.1], [-5.9, 1.0], [-5.9, 6.0], [-2.5, 6.0],
      [3.7, -4.1], [5.1, -4.1], [3.7, 4.1], [5.1, 4.1],
    ] as Array<[number, number]>) {
      b.addCylinder(0.22, 0.26, 4.6, 8, PAL.steel, { x: px, y: -0.2, z: pz });
    }

    // Helper: marine fuel dispenser + black hanging fuel hose loop facing slip (+X)
    const addDispenser = (z: number, glowCol: number) => {
      b.addBox(0.75, 1.65, 0.82, PAL.whitewash, { x: dockX + 0.6, y: 2.02, z });
      b.addBox(0.8, 0.36, 0.86, PAL.fuelOrange, { x: dockX + 0.6, y: 2.94, z });
      g.addBox(0.82, 0.36, 0.54, glowCol, { x: dockX + 0.6, y: 2.34, z, shadeBottom: 0 });
      b.addTorus(0.28, 0.055, 6, 10, 0x20262e, { x: dockX + 0.6, y: 2.05, z: z + 0.48, ry: Math.PI * 0.5 });
    };

    // Compact fuel attendant booth at quay end of bunkering pontoon
    b.addBox(2.2, 2.25, 2.25, PAL.whitewash, { x: dockX - 0.2, y: 2.3, z: -2.4 });
    b.addBox(2.35, 0.32, 2.38, PAL.chandleryBlue, { x: dockX - 0.2, y: 3.48, z: -2.4 });
    g.addBox(0.14, 0.9, 1.45, PAL.warmLight, { x: dockX + 0.92, y: 2.5, z: -2.4, shadeBottom: 0 });

    if (tier === 1) {
      addDispenser(1.2, PAL.warmLight);
      addDispenser(3.8, PAL.warmLight);
      for (const pz of [-0.6, 4.8]) {
        b.addCylinder(0.14, 0.16, 3.2, 8, PAL.steel, { x: dockX - 0.4, y: 2.78, z: pz });
      }
      b.addBox(3.8, 0.26, 7.6, PAL.whitewash, { x: dockX + 0.1, y: 4.42, z: 2.1 });
      b.addBox(3.92, 0.18, 7.72, PAL.chandleryBlue, { x: dockX + 0.1, y: 4.62, z: 2.1 });
      b.addBox(3.96, 0.12, 7.76, PAL.fuelOrange, { x: dockX + 0.1, y: 4.78, z: 2.1 });
    } else if (tier === 2) {
      b.addCylinder(0.82, 0.82, 3.2, 10, PAL.fuelOrange, { x: 2.0, y: 2.1, z: -5.4, rz: Math.PI * 0.5 });
      addDispenser(0.8, PAL.warmLight);
      addDispenser(3.6, PAL.warmLight);
      for (const pz of [-3.4, 5.2]) {
        b.addCylinder(0.18, 0.2, 3.5, 8, PAL.steel, { x: dockX - 0.4, y: 2.92, z: pz });
      }
      b.addBox(4.2, 0.32, 9.8, PAL.whitewash, { x: dockX + 0.1, y: 4.7, z: 0.9 });
      b.addBox(4.32, 0.22, 9.94, PAL.chandleryBlue, { x: dockX + 0.1, y: 4.94, z: 0.9 });
      b.addBox(4.36, 0.14, 9.98, PAL.fuelOrange, { x: dockX + 0.1, y: 5.12, z: 0.9 });
      g.addBox(0.55, 0.12, 7.8, PAL.warmLight, { x: dockX + 1.1, y: 4.5, z: 1.2, shadeBottom: 0 });
    } else {
      b.addCylinder(0.82, 0.82, 3.2, 10, PAL.whitewash, { x: 2.0, y: 2.1, z: -5.4, rz: Math.PI * 0.5 });
      b.addCylinder(0.86, 0.86, 0.65, 10, PAL.gateGreen, { x: 2.0, y: 2.1, z: -5.4, rz: Math.PI * 0.5 });
      addDispenser(0.2, PAL.warmLight);
      addDispenser(2.5, PAL.warmLight);
      addDispenser(4.6, PAL.cyanGlow);
      for (const pz of [-3.2, 1.0, 5.2]) {
        b.addBox(0.4, 3.8, 0.34, PAL.steel, { x: dockX - 0.3, y: 3.1, z: pz });
      }
      b.addBox(4.4, 0.28, 10.2, PAL.whitewash, { x: dockX + 0.1, y: 5.08, z: 1.0, rz: 0.1 });
      b.addBox(3.8, 0.1, 9.4, PAL.solarBlue, { x: dockX + 0.1, y: 5.26, z: 1.0, rz: 0.1 });
      g.addBox(0.2, 0.18, 9.6, PAL.cyanGlow, { x: dockX + 2.25, y: 4.9, z: 1.0, shadeBottom: 0 });
    }
  }

  // ---------------------------------------------------------------------------
  // 5. SEAFOOD SHED (LAND_YARD)
  // Corrugated roof ribs, wooden loading dock with colorful fish crates, cyan chiller & silver piping, barn door!
  // ---------------------------------------------------------------------------
  private buildSeafoodShed(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Concrete plinth sunk down to localY=-0.35 into quay slab
    b.addBox(10.4, 0.69, 9.4, PAL.concrete, { y: -0.005 });
    // Wooden loading dock along front (+Z)
    b.addBox(9.2, 0.28, 2.4, PAL.timber, { y: 0.46, z: 3.1 });

    // Stacked colorful coastal fish crates on loading dock
    const addCrateStack = (cx: number, cz: number) => {
      b.addBox(0.95, 0.58, 0.78, 0x00a8c6, { x: cx, y: 0.88, z: cz });
      b.addBox(0.92, 0.58, 0.76, PAL.fuelOrange, { x: cx + 1.02, y: 0.88, z: cz - 0.15, ry: 0.14 });
      b.addBox(0.88, 0.54, 0.72, PAL.teak, { x: cx + 0.48, y: 1.44, z: cz - 0.05, ry: -0.1 });
    };
    addCrateStack(2.2, 3.15);

    if (tier === 1) {
      // Classic fish market gable hall with corrugated roof ribs & sliding timber barn door
      b.addBox(6.8, 3.1, 5.2, PAL.timber, { x: -0.9, y: 1.88, z: -0.6 });
      b.addGableRoof(7.4, 1.95, 5.8, PAL.slateRoof, { x: -0.9, y: 3.42, z: -0.6 });
      // Crisp corrugated slate roof ribs
      for (let rx = -4.1; rx <= 2.3; rx += 0.9) {
        b.addBox(0.12, 0.16, 3.25, 0x36424d, { x: rx, y: 4.44, z: 0.82, rx: 0.56 });
        b.addBox(0.12, 0.16, 3.25, 0x36424d, { x: rx, y: 4.44, z: -2.02, rx: -0.56 });
      }
      // Sliding timber barn door + iron rail track
      b.addBox(2.2, 2.25, 0.16, PAL.timberDark, { x: -0.4, y: 1.46, z: 2.04 });
      b.addBox(3.4, 0.12, 0.18, 0x2a323b, { x: -0.4, y: 2.66, z: 2.06 });
      // Cyan exterior refrigeration unit + silver condenser piping
      b.addBox(2.1, 1.65, 2.6, 0x00a8c6, { x: 3.55, y: 1.16, z: -0.8 });
      b.addCylinder(0.12, 0.12, 2.2, 6, PAL.steelLight, { x: 2.55, y: 2.25, z: -0.8, rz: Math.PI * 0.5 });
      b.addCylinder(0.12, 0.12, 1.5, 6, PAL.steelLight, { x: 3.55, y: 2.45, z: -1.4 });
      g.addBox(1.35, 0.9, 0.12, PAL.warmLight, { x: -2.7, y: 2.05, z: 2.02, shadeBottom: 0 });
    } else if (tier === 2) {
      // Vaulted Hanseatic brick market hall with corrugated ribs & cyan cold-room annex
      b.addBox(6.6, 4.1, 6.2, PAL.brick, { x: -1.4, y: 2.38, z: -0.7 });
      b.addGableRoof(7.0, 2.3, 6.6, PAL.slateRoof, { x: -1.4, y: 4.43, z: -0.7 });
      for (let rx = -4.4; rx <= 1.6; rx += 1.0) {
        b.addBox(0.12, 0.16, 3.8, 0x36424d, { x: rx, y: 5.62, z: 0.92, rx: 0.58 });
      }
      b.addBox(4.4, 1.1, 0.35, PAL.whitewash, { x: -1.4, y: 5.0, z: 2.42 });
      b.addBox(2.8, 2.5, 0.16, PAL.timberDark, { x: -1.4, y: 1.6, z: 2.44 });
      // Cyan insulated cold-room annex with rooftop chillers & exterior silver pipes
      b.addBox(3.4, 3.2, 5.2, 0x00a8c6, { x: 3.1, y: 1.94, z: -0.9 });
      b.addBox(3.6, 0.3, 5.4, PAL.steelLight, { x: 3.1, y: 3.65, z: -0.9 });
      b.addBox(1.2, 0.72, 1.2, PAL.whitewash, { x: 3.1, y: 4.1, z: -1.7 });
      b.addBox(1.2, 0.72, 1.2, PAL.whitewash, { x: 3.1, y: 4.1, z: 0.1 });
      b.addCylinder(0.12, 0.12, 2.8, 6, PAL.steelLight, { x: 1.6, y: 3.3, z: -0.9, rz: Math.PI * 0.5 });
      g.addBox(1.8, 1.0, 0.14, PAL.warmLight, { x: -3.5, y: 2.8, z: 2.44, shadeBottom: 0 });
      g.addBox(1.6, 0.5, 0.14, PAL.cyanGlow, { x: 3.1, y: 2.9, z: 1.72, shadeBottom: 0 });
    } else {
      // Tier 3: Modern stainless cold-chain auction hall with sawtooth skylights & cryo-silos
      b.addBox(9.4, 4.6, 6.4, PAL.steelLight, { y: 2.64, z: -0.8 });
      for (const sx of [-2.8, 0, 2.8]) {
        b.addGableRoof(2.6, 1.6, 6.2, PAL.slateRoof, { x: sx, y: 4.94, z: -0.8 });
        g.addBox(2.2, 0.7, 0.14, PAL.cyanGlow, { x: sx, y: 5.5, z: 2.34, shadeBottom: 0 });
      }
      b.addBox(8.8, 0.28, 2.0, 0x00a8c6, { y: 3.4, z: 3.25 });
      b.addCylinder(0.82, 0.82, 4.8, 10, PAL.whitewash, { x: 4.0, y: 2.75, z: -3.4 });
      b.addCylinder(0.82, 0.82, 4.8, 10, PAL.whitewash, { x: 2.1, y: 2.75, z: -3.4 });
      g.addBox(7.8, 1.65, 0.14, PAL.warmLight, { y: 1.8, z: 2.44, shadeBottom: 0 });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. SEASIDE BISTRO (LAND_YARD)
  // Timber terrace, red-and-white striped awning, 3 café tables with colorful parasols & warm terrace lamps!
  // ---------------------------------------------------------------------------
  private buildSeasideBistro(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Raised teak waterfront terrace sunk cleanly down to localY=-0.35
    b.addBox(10.4, 0.73, 9.6, PAL.teak, { y: 0.015 });
    // Low timber terrace railing posts on front-left & front-right (open center entrance)
    for (const rx of [-4.9, -2.5, 2.5, 4.9]) {
      b.addBox(0.16, 0.9, 0.16, PAL.timberDark, { x: rx, y: 0.82, z: 4.55 });
    }
    b.addBox(2.5, 0.1, 0.14, PAL.timberDark, { x: -3.7, y: 1.24, z: 4.55 });
    b.addBox(2.5, 0.1, 0.14, PAL.timberDark, { x: 3.7, y: 1.24, z: 4.55 });

    // Warm terrace lamp posts flanking front corners
    for (const lx of [-4.75, 4.75]) {
      b.addCylinder(0.07, 0.09, 2.35, 6, 0x2c3642, { x: lx, y: 1.55, z: 4.3 });
      g.addSphere(0.2, 8, 6, PAL.warmLight, { x: lx, y: 2.82, z: 4.3, shadeBottom: 0 });
    }

    // Helper: café table + 2 chairs + colorful coastal parasol
    const addParasolTable = (tx: number, tz: number, parasolCol: number) => {
      b.addCylinder(0.58, 0.58, 0.08, 8, PAL.whitewash, { x: tx, y: 1.08, z: tz });
      b.addCylinder(0.06, 0.08, 0.72, 6, PAL.steel, { x: tx, y: 0.72, z: tz });
      b.addBox(0.42, 0.48, 0.42, PAL.timber, { x: tx - 0.72, y: 0.62, z: tz });
      b.addBox(0.42, 0.48, 0.42, PAL.timber, { x: tx + 0.72, y: 0.62, z: tz });
      b.addCylinder(0.045, 0.05, 1.95, 6, PAL.timberDark, { x: tx, y: 1.75, z: tz });
      b.addCone(1.18, 0.52, 8, parasolCol, { x: tx, y: 2.75, z: tz });
    };

    if (tier === 1) {
      // Coastal bistro pavilion with red-and-white striped awning & 3 colorful parasol café tables!
      b.addBox(6.8, 3.0, 4.6, PAL.whitewash, { y: 1.88, z: -1.8 });
      b.addGableRoof(7.4, 1.85, 5.2, PAL.terracotta, { y: 3.38, z: -1.8 });
      // Crisp red-and-white striped awning over serving counter
      for (let i = -2; i <= 2; i++) {
        b.addBox(1.22, 0.14, 1.95, i % 2 === 0 ? PAL.bistroRed : PAL.whitewash, {
          x: i * 1.22,
          y: 2.58,
          z: 1.35,
          rx: 0.28,
        });
      }
      // Serving counter ledge & warm illuminated counter window
      b.addBox(4.8, 0.16, 0.65, PAL.timber, { y: 1.4, z: 0.72 });
      g.addBox(4.4, 1.12, 0.12, PAL.warmLight, { y: 2.02, z: 0.52, shadeBottom: 0 });
      // 3 café tables with colorful parasols (red, navy, cream)
      addParasolTable(-3.1, 2.95, PAL.bistroRed);
      addParasolTable(0.0, 3.25, PAL.chandleryBlue);
      addParasolTable(3.1, 2.95, PAL.beaconGold);
    } else if (tier === 2) {
      // Two-bay brick & cream coastal café terrace with wide striped awning & parasols
      b.addBox(8.6, 3.6, 5.0, PAL.brick, { y: 2.18, z: -1.6 });
      b.addGableRoof(9.0, 2.1, 5.4, PAL.terracotta, { y: 3.98, z: -1.6 });
      for (let i = -3; i <= 3; i++) {
        b.addBox(1.18, 0.14, 2.25, i % 2 === 0 ? PAL.bistroRed : PAL.whitewash, {
          x: i * 1.18,
          y: 2.9,
          z: 1.85,
          rx: 0.24,
        });
      }
      addParasolTable(-3.2, 3.2, PAL.bistroRed);
      addParasolTable(0.0, 3.35, PAL.whitewash);
      addParasolTable(3.2, 3.2, PAL.chandleryBlue);
      g.addBox(6.8, 1.5, 0.14, PAL.warmLight, { y: 1.85, z: 0.92, shadeBottom: 0 });
      for (let lx = -3.6; lx <= 3.6; lx += 1.2) {
        g.addSphere(0.14, 6, 4, PAL.warmLight, { x: lx, y: 2.58, z: 2.95, shadeBottom: 0 });
      }
    } else {
      // Tier 3: Architectural Glass & Timber Waterfront Dining Pavilion with festoon lights & parasols
      b.addBox(8.8, 4.2, 5.4, PAL.timberDark, { y: 2.48, z: -1.4 });
      g.addBox(8.2, 3.1, 5.52, PAL.warmLight, { y: 2.3, z: -1.4, shadeBottom: 0 });
      g.addBox(8.92, 3.1, 4.6, PAL.warmLight, { y: 2.3, z: -1.4, shadeBottom: 0 });
      b.addBox(10.6, 0.34, 7.4, PAL.whitewash, { y: 4.85, z: -0.6, rx: -0.09 });
      b.addBox(10.2, 0.18, 7.0, PAL.teak, { y: 4.68, z: -0.6, rx: -0.09 });
      addParasolTable(-2.8, 3.2, PAL.bistroRed);
      addParasolTable(2.8, 3.2, PAL.chandleryBlue);
      for (const px of [-4.4, 0, 4.4]) {
        b.addBox(0.24, 3.4, 0.24, PAL.timberDark, { x: px, y: 2.08, z: 3.9 });
      }
      b.addBox(9.2, 0.22, 0.28, PAL.timberDark, { y: 3.75, z: 3.9 });
      for (let lx = -4.0; lx <= 4.0; lx += 1.0) {
        g.addSphere(0.16, 6, 4, PAL.warmLight, { x: lx, y: 3.55, z: 3.9, shadeBottom: 0 });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7. CHANDLERY WORKSHOP & SLIPWAY (LAND_YARD)
  // Sloped concrete slipway with boat cradle, blue-trimmed boatyard hall, wide timber doors & jib crane!
  // ---------------------------------------------------------------------------
  private buildChandleryWorkshop(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Concrete apron sunk cleanly down to localY=-0.35 into quay slab
    b.addBox(10.6, 0.69, 9.8, PAL.concrete, { y: -0.005 });

    // Sloped concrete boat-launch slipway apron on East side (+X = 3.2) inclining seaward (+Z)
    b.addBox(3.4, 0.32, 6.6, 0xb8b5ae, { x: 3.25, y: 0.14, z: 2.15, rx: 0.12 });
    // Twin steel slipway haul-out rails
    b.addBox(0.12, 0.1, 6.4, PAL.steel, { x: 2.45, y: 0.34, z: 2.15, rx: 0.12 });
    b.addBox(0.12, 0.1, 6.4, PAL.steel, { x: 4.05, y: 0.34, z: 2.15, rx: 0.12 });
    // Timber boat cradle & small hull under refit perched on slipway!
    b.addBox(2.05, 0.38, 3.4, PAL.timberDark, { x: 3.25, y: 0.62, z: 0.45, rx: 0.1 });
    b.addBoatHull(1.85, 0.95, 4.1, PAL.whitewash, { x: 3.25, y: 1.24, z: 0.45, rx: 0.1 });
    b.addBoatHull(1.88, 0.18, 3.95, PAL.chandleryBlue, { x: 3.25, y: 1.02, z: 0.45, rx: 0.1 });

    if (tier === 1) {
      // Blue-trimmed boatyard workshop hall with wide double timber barn doors & spar rack
      b.addBox(6.6, 3.5, 6.2, PAL.limestone, { x: -1.6, y: 2.08, z: -1.0 });
      b.addGableRoof(7.2, 2.05, 6.8, PAL.chandleryBlue, { x: -1.6, y: 3.83, z: -1.0 });
      // Blue trim fascia & wide double timber barn doors
      b.addBox(6.8, 0.22, 6.4, PAL.chandleryBlue, { x: -1.6, y: 3.74, z: -1.0 });
      b.addBox(2.9, 2.6, 0.18, PAL.timberDark, { x: -1.6, y: 1.62, z: 2.12 });
      b.addBox(0.14, 2.6, 0.22, PAL.whitewash, { x: -1.6, y: 1.62, z: 2.14 });
      // Spare mast & timber rack beside slipway
      b.addCylinder(0.1, 0.12, 4.6, 6, PAL.teak, { x: 3.3, y: 0.72, z: -3.4, rz: Math.PI * 0.5 });
      g.addBox(1.3, 0.9, 0.12, PAL.warmLight, { x: -3.7, y: 2.35, z: 2.12, shadeBottom: 0 });
      g.addBox(1.3, 0.9, 0.12, PAL.warmLight, { x: 0.5, y: 2.35, z: 2.12, shadeBottom: 0 });
    } else if (tier === 2) {
      // Expanded brick & blue boatyard hall + slipway cradle + jib crane pedestal
      b.addBox(6.8, 4.4, 6.8, PAL.brick, { x: -1.6, y: 2.54, z: -1.0 });
      b.addGableRoof(7.4, 2.2, 7.2, PAL.chandleryBlue, { x: -1.6, y: 4.74, z: -1.0 });
      b.addBox(3.4, 3.1, 0.2, PAL.timberDark, { x: -1.6, y: 1.9, z: 2.42 });
      b.addCylinder(0.65, 0.78, 0.7, 8, PAL.concrete, { x: 3.8, y: 0.7, z: -2.8 });
      g.addBox(5.8, 0.85, 0.14, PAL.warmLight, { x: -1.6, y: 4.1, z: 2.44, shadeBottom: 0 });
    } else {
      // Tier 3: Full Yacht Refit Hall with clerestory skylight & blue travellift gantry
      b.addBox(7.2, 5.4, 7.2, PAL.limestone, { x: -1.5, y: 3.04, z: -1.0 });
      b.addBox(7.6, 0.45, 7.5, PAL.chandleryBlue, { x: -1.5, y: 5.85, z: -1.0 });
      b.addBox(5.2, 1.35, 3.2, PAL.slateRoof, { x: -1.5, y: 6.72, z: -1.0 });
      g.addBox(4.8, 0.8, 3.32, PAL.warmLight, { x: -1.5, y: 6.72, z: -1.0, shadeBottom: 0 });
      g.addBox(4.0, 3.4, 0.16, PAL.warmLight, { x: -1.5, y: 2.1, z: 2.62, shadeBottom: 0 });
      for (const gx of [2.25, 4.35]) {
        for (const gz of [-1.4, 2.6]) {
          b.addBox(0.32, 4.8, 0.32, PAL.chandleryBlue, { x: gx, y: 2.74, z: gz });
        }
      }
      b.addBox(2.45, 0.42, 4.4, PAL.fuelOrange, { x: 3.3, y: 5.15, z: 0.6 });
      b.addCylinder(0.65, 0.78, 0.7, 8, PAL.concrete, { x: 3.8, y: 0.7, z: -2.8 });
    }
  }

  private createJibCranePart(tier: 1 | 2 | 3): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(3.8, 1.05, -2.8);
    const b = new GeometryBatcher();
    const h = tier === 3 ? 4.4 : 3.5;
    b.addCylinder(0.24, 0.3, h, 8, PAL.fuelOrange, { y: h * 0.5 });
    b.addBox(0.24, 0.28, 3.6, PAL.fuelOrange, { y: h + 0.35, z: 1.5, rx: -0.22 });
    b.addBox(0.55, 0.45, 0.7, PAL.steel, { y: h - 0.15, z: -0.45 });
    b.addCylinder(0.04, 0.04, 1.8, 4, PAL.steel, { y: h - 0.1, z: 2.95 });
    group.add(new THREE.Mesh(b.build(), this.matteMaterial));
    return group;
  }

  // ---------------------------------------------------------------------------
  // 8. COASTAL GATE (CORRIDOR at [-12, 2, -29] — straddles road cleanly!)
  // Gatehouse, red-and-white striped barrier arm & timber fence posts flanking road!
  // ---------------------------------------------------------------------------
  private buildCoastalGate(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    // Grounded concrete shoulder pads sunk cleanly down to localY=-0.35 (central road remains open!)
    b.addBox(13.2, 0.48, 2.8, PAL.limestone, { y: -0.11, z: -3.7 });
    b.addBox(13.2, 0.48, 2.6, PAL.limestone, { y: -0.11, z: 4.4 });
    // Timber coastal fence posts lining both road shoulders (leaving central road clear for vans!)
    for (const fx of [-5.8, -4.4, 4.4, 5.8]) {
      b.addBox(0.22, 1.15, 0.22, PAL.timberDark, { x: fx, y: 0.6, z: -3.7 });
      b.addBox(0.22, 1.15, 0.22, PAL.timberDark, { x: fx, y: 0.6, z: 4.4 });
    }
    b.addBox(1.8, 0.12, 0.12, PAL.timber, { x: -5.1, y: 0.9, z: -3.7 });
    b.addBox(1.8, 0.12, 0.12, PAL.timber, { x: 5.1, y: 0.9, z: -3.7 });
    b.addBox(1.8, 0.12, 0.12, PAL.timber, { x: -5.1, y: 0.9, z: 4.4 });
    b.addBox(1.8, 0.12, 0.12, PAL.timber, { x: 5.1, y: 0.9, z: 4.4 });

    if (tier === 1) {
      // Cozy brick & timber gatehouse + crisp red-and-white striped barrier arm
      b.addBox(3.5, 2.75, 2.45, PAL.brick, { x: -1.6, y: 1.46, z: -3.6 });
      b.addGableRoof(4.0, 1.25, 2.95, PAL.terracotta, { x: -1.6, y: 2.84, z: -3.6 });
      b.addBox(1.8, 1.1, 0.12, PAL.whitewash, { x: -1.6, y: 1.82, z: -2.36 });
      g.addBox(1.5, 0.86, 0.14, PAL.warmLight, { x: -1.6, y: 1.82, z: -2.33, shadeBottom: 0 });
      // Boom barrier pedestal & raised red-and-white striped arm (lets vans drive cleanly under!)
      b.addBox(0.6, 1.35, 0.6, PAL.whitewash, { x: 0.6, y: 0.74, z: 4.35 });
      b.addBox(0.64, 0.36, 0.64, PAL.bistroRed, { x: 0.6, y: 1.24, z: 4.35 });
      for (let s = 0; s < 5; s++) {
        b.addBox(0.16, 0.85, 0.16, s % 2 === 0 ? PAL.bistroRed : PAL.whitewash, {
          x: 0.6,
          y: 1.75 + s * 0.72,
          z: 3.9 - s * 0.42,
          rx: 0.54,
        });
      }
      b.addBox(1.0, 2.2, 1.0, PAL.limestone, { x: 3.1, y: 1.2, z: -3.6 });
      b.addBox(1.0, 2.2, 1.0, PAL.limestone, { x: 3.1, y: 1.2, z: 4.35 });
    } else if (tier === 2) {
      b.addBox(3.6, 3.2, 2.4, PAL.brick, { x: 0, y: 1.65, z: -3.6 });
      b.addBox(3.6, 3.2, 2.4, PAL.brick, { x: 0, y: 1.65, z: 4.4 });
      g.addBox(2.2, 1.2, 0.14, PAL.warmLight, { x: 0, y: 1.9, z: -2.38, shadeBottom: 0 });
      g.addBox(2.2, 1.2, 0.14, PAL.warmLight, { x: 0, y: 1.9, z: 3.18, shadeBottom: 0 });
      b.addBox(4.8, 0.55, 11.2, PAL.limestone, { x: 0, y: 4.45, z: 0.4 });
      b.addGableRoof(5.2, 1.4, 11.4, PAL.slateRoof, { x: 0, y: 4.72, z: 0.4 });
      g.addBox(0.32, 0.45, 1.2, PAL.gateGreen, { x: 2.45, y: 4.45, z: -0.6, shadeBottom: 0 });
      g.addBox(0.32, 0.45, 1.2, PAL.gateGreen, { x: 2.45, y: 4.45, z: 1.8, shadeBottom: 0 });
      g.addBox(0.32, 0.45, 1.2, PAL.gateGreen, { x: -2.45, y: 4.45, z: -0.6, shadeBottom: 0 });
      g.addBox(0.32, 0.45, 1.2, PAL.gateGreen, { x: -2.45, y: 4.45, z: 1.8, shadeBottom: 0 });
    } else {
      for (const sz of [-3.8, 4.5]) {
        b.addBox(4.2, 4.8, 1.6, PAL.whitewash, { x: 0, y: 2.45, z: sz });
        b.addBox(4.4, 0.6, 1.8, PAL.gateGreen, { x: 0, y: 4.75, z: sz });
      }
      b.addBox(5.6, 0.65, 11.8, PAL.whitewash, { x: 0, y: 5.15, z: 0.35 });
      b.addBox(4.8, 0.16, 10.6, PAL.solarBlue, { x: 0, y: 5.55, z: 0.35 });
      g.addBox(5.72, 0.24, 8.2, PAL.cyanGlow, { x: 0, y: 5.05, z: 0.35, shadeBottom: 0 });
      g.addBox(2.4, 1.4, 0.14, PAL.warmLight, { x: 0, y: 2.0, z: -2.96, shadeBottom: 0 });
      g.addBox(2.4, 1.4, 0.14, PAL.warmLight, { x: 0, y: 2.0, z: 3.66, shadeBottom: 0 });
    }
  }

  // ---------------------------------------------------------------------------
  // 9. MARINA PARKING (CORRIDOR at [12, 2, -29])
  // Colorful stylized parked cars, timber fence posts & modern wooden transit shelter!
  // ---------------------------------------------------------------------------
  private buildMarinaParking(b: GeometryBatcher, g: GeometryBatcher, tier: 1 | 2 | 3): void {
    const addParkedCar = (x: number, z: number, col: number, ry: number) => {
      b.addBox(1.52, 0.56, 3.0, col, { x, y: 0.48, z, ry });
      b.addBox(1.28, 0.48, 1.55, PAL.whitewash, { x, y: 0.94, z, ry });
      b.addBox(1.32, 0.34, 1.28, 0x263a4f, { x, y: 0.95, z, ry }); // tinted windows
    };

    // North parking bays & south transit drop-off apron sunk cleanly down to localY=-0.35!
    b.addBox(13.2, 0.58, 4.1, PAL.limestone, { y: -0.06, z: -3.85 });
    b.addBox(13.2, 0.58, 3.3, PAL.limestone, { y: -0.06, z: 4.15 });

    // Timber perimeter fence posts along north edge
    for (let fx = -6.0; fx <= 6.0; fx += 2.4) {
      b.addBox(0.18, 0.92, 0.18, PAL.timberDark, { x: fx, y: 0.64, z: -5.7 });
    }
    b.addBox(12.2, 0.1, 0.1, PAL.timber, { x: 0, y: 0.92, z: -5.7 });

    if (tier === 1) {
      for (const lx of [-4.5, -1.5, 1.5, 4.5]) {
        b.addBox(0.14, 0.04, 3.2, PAL.whitewash, { x: lx, y: 0.25, z: -3.85, shadeBottom: 0 });
      }
      addParkedCar(-3.0, -3.9, PAL.chandleryBlue, 0);
      addParkedCar(0.0, -3.9, PAL.bistroRed, 0);
      addParkedCar(3.0, -3.9, PAL.gateGreen, 0);
      addParkedCar(4.2, 4.15, PAL.beaconGold, Math.PI * 0.5);
      // Modern wooden coastal transit shelter on south apron
      b.addBox(4.8, 2.25, 1.85, PAL.timber, { x: -2.0, y: 1.34, z: 4.2 });
      g.addBox(4.0, 1.45, 1.96, PAL.warmLight, { x: -2.0, y: 1.4, z: 4.2, shadeBottom: 0 });
      b.addBox(5.5, 0.22, 2.55, PAL.teak, { x: -2.0, y: 2.56, z: 4.15, rx: -0.08 });
    } else if (tier === 2) {
      addParkedCar(-4.2, -3.9, PAL.chandleryBlue, 0);
      addParkedCar(-1.6, -3.9, PAL.whitewash, 0);
      addParkedCar(1.0, -3.9, PAL.bistroRed, 0);
      addParkedCar(3.8, -3.9, PAL.gateGreen, 0);
      b.addBox(5.8, 2.5, 2.0, PAL.timberDark, { x: -1.0, y: 1.45, z: 4.2 });
      g.addBox(5.0, 1.7, 2.12, PAL.warmLight, { x: -1.0, y: 1.5, z: 4.2, shadeBottom: 0 });
      b.addBox(6.6, 0.26, 2.8, PAL.whitewash, { x: -1.0, y: 2.8, z: 4.1 });
      b.addBox(3.2, 0.45, 1.6, PAL.limestone, { x: 4.2, y: 0.42, z: 4.2 });
      b.addSphere(0.7, 7, 5, PAL.foliage, { x: 3.5, y: 1.0, z: 4.2 });
      b.addSphere(0.62, 7, 5, PAL.foliage, { x: 4.8, y: 0.95, z: 4.2 });
    } else {
      addParkedCar(-4.2, -3.9, PAL.whitewash, 0);
      addParkedCar(-1.4, -3.9, PAL.chandleryBlue, 0);
      addParkedCar(1.4, -3.9, PAL.gateGreen, 0);
      addParkedCar(4.2, -3.9, PAL.beaconGold, 0);
      for (const px of [-4.8, 0, 4.8]) {
        b.addBox(0.32, 3.1, 0.36, PAL.steel, { x: px, y: 1.75, z: -3.8 });
        b.addBox(0.36, 1.2, 0.36, PAL.whitewash, { x: px + 1.2, y: 0.8, z: -2.4 });
        g.addBox(0.28, 0.36, 0.4, PAL.cyanGlow, { x: px + 1.2, y: 1.15, z: -2.4, shadeBottom: 0 });
      }
      b.addBox(12.6, 0.24, 4.2, PAL.whitewash, { y: 3.4, z: -3.8, rx: 0.16 });
      b.addBox(12.0, 0.1, 3.7, PAL.solarBlue, { y: 3.56, z: -3.8, rx: 0.16 });
      b.addBox(7.2, 2.8, 2.4, PAL.slateRoof, { x: 0, y: 1.6, z: 4.2 });
      g.addBox(6.4, 2.0, 2.52, PAL.warmLight, { x: 0, y: 1.65, z: 4.2, shadeBottom: 0 });
      b.addBox(8.2, 0.26, 3.1, PAL.whitewash, { x: 0, y: 3.1, z: 4.2 });
      g.addBox(7.6, 0.14, 0.18, PAL.cyanGlow, { x: 0, y: 2.95, z: 2.68, shadeBottom: 0 });
    }
  }

  public dispose(): void {
    this.matteMaterial.dispose();
    this.disabledMaterial.dispose();
    this.emissiveMaterial.dispose();
    this.ghostValidMaterial.dispose();
    this.ghostSynergyMaterial.dispose();
    this.ghostInvalidMaterial.dispose();
    for (const geom of this.ghostGeomCache.values()) {
      geom.dispose();
    }
    this.ghostGeomCache.clear();
  }
}

/**
 * Pooled glowing teal/gold Synergy Arcs connecting a hovered placement ghost or
 * selected building to its adjacent synergy partners. Zero per-frame allocations.
 */
export class SynergyArcOverlay {
  public readonly group = new THREE.Group();
  private readonly maxArcs = 6;
  private readonly lines: THREE.Line[] = [];
  private readonly lineMaterials: THREE.LineBasicMaterial[] = [];
  private readonly pulseDots: THREE.Mesh[] = [];
  private readonly arcCurves: Array<{
    active: boolean;
    p0: THREE.Vector3;
    p1: THREE.Vector3;
    p2: THREE.Vector3;
  }> = [];

  private readonly dotGeom: THREE.SphereGeometry;
  private readonly dotMat: THREE.MeshBasicMaterial;
  private readonly _tmpPos = new THREE.Vector3();

  constructor() {
    this.group.name = 'synergy_arcs';
    this.dotGeom = new THREE.SphereGeometry(0.42, 8, 6);
    this.dotMat = new THREE.MeshBasicMaterial({
      color: 0x4cd7eb,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });

    const segments = 24;
    for (let i = 0; i < this.maxArcs; i++) {
      const positions = new Float32Array((segments + 1) * 3);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0x38d9c0,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const line = new THREE.Line(geom, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.group.add(line);
      this.lines.push(line);
      this.lineMaterials.push(mat);

      const dot = new THREE.Mesh(this.dotGeom, this.dotMat);
      dot.visible = false;
      this.group.add(dot);
      this.pulseDots.push(dot);

      this.arcCurves.push({
        active: false,
        p0: new THREE.Vector3(),
        p1: new THREE.Vector3(),
        p2: new THREE.Vector3(),
      });
    }
  }

  public setArcs(
    origin: THREE.Vector3 | null,
    targets: THREE.Vector3[],
    colorHex = 0x38d9c0,
  ): void {
    this.dotMat.color.setHex(colorHex);
    const segments = 24;

    for (let i = 0; i < this.maxArcs; i++) {
      const line = this.lines[i]!;
      const dot = this.pulseDots[i]!;
      const curve = this.arcCurves[i]!;
      const mat = this.lineMaterials[i]!;
      const target = origin && i < targets.length ? targets[i] : undefined;

      if (!origin || !target) {
        line.visible = false;
        dot.visible = false;
        curve.active = false;
        continue;
      }

      curve.active = true;
      curve.p0.copy(origin);
      curve.p2.copy(target);
      const dist = origin.distanceTo(target);
      curve.p1.set(
        (origin.x + target.x) * 0.5,
        Math.max(origin.y, target.y) + Math.min(11, 3.8 + dist * 0.22),
        (origin.z + target.z) * 0.5,
      );

      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let s = 0; s <= segments; s++) {
        const t = s / segments;
        const omt = 1 - t;
        const x = omt * omt * curve.p0.x + 2 * omt * t * curve.p1.x + t * t * curve.p2.x;
        const y = omt * omt * curve.p0.y + 2 * omt * t * curve.p1.y + t * t * curve.p2.y;
        const z = omt * omt * curve.p0.z + 2 * omt * t * curve.p1.z + t * t * curve.p2.z;
        posAttr.setXYZ(s, x, y, z);
      }
      posAttr.needsUpdate = true;

      mat.color.setHex(colorHex);
      line.visible = true;
      dot.visible = true;
    }
  }

  public update(elapsedSec: number): void {
    for (let i = 0; i < this.maxArcs; i++) {
      const curve = this.arcCurves[i]!;
      if (!curve.active) continue;
      const dot = this.pulseDots[i]!;
      const t = (elapsedSec * 0.72 + i * 0.23) % 1;
      const omt = 1 - t;
      this._tmpPos.set(
        omt * omt * curve.p0.x + 2 * omt * t * curve.p1.x + t * t * curve.p2.x,
        omt * omt * curve.p0.y + 2 * omt * t * curve.p1.y + t * t * curve.p2.y,
        omt * omt * curve.p0.z + 2 * omt * t * curve.p1.z + t * t * curve.p2.z,
      );
      dot.position.copy(this._tmpPos);
    }
  }

  public dispose(): void {
    for (const line of this.lines) {
      line.geometry.dispose();
    }
    for (const mat of this.lineMaterials) {
      mat.dispose();
    }
    this.dotGeom.dispose();
    this.dotMat.dispose();
  }
}

/**
 * Single InstancedMesh rendering subtle floating diamond status / bottleneck beacons
 * above bottleneck-link or disabled buildings (1 draw call total!).
 */
export class StatusBeaconLayer {
  public readonly mesh: THREE.InstancedMesh;
  private readonly geom: THREE.OctahedronGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly maxCount = 12;

  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _color = new THREE.Color();

  constructor() {
    this.geom = new THREE.OctahedronGeometry(0.68, 0);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    this.mesh = new THREE.InstancedMesh(this.geom, this.mat, this.maxCount);
    this.mesh.name = 'status_beacons';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  public update(
    items: ReadonlyArray<{ x: number; y: number; z: number; colorHex: number }>,
    activeCount: number,
    elapsedSec: number,
  ): void {
    const count = Math.min(this.maxCount, activeCount, items.length);
    this.mesh.count = count;
    if (count === 0) return;

    const bob = Math.sin(elapsedSec * 3.1) * 0.42;
    const pulse = 0.92 + 0.14 * Math.sin(elapsedSec * 4.2);

    for (let i = 0; i < count; i++) {
      const item = items[i]!;
      this._pos.set(item.x, item.y + bob, item.z);
      this._euler.set(0, elapsedSec * 1.9 + i * 0.7, 0);
      this._quat.setFromEuler(this._euler);
      this._scale.set(pulse, pulse * 1.35, pulse);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.mesh.setMatrixAt(i, this._mat4);
      this._color.setHex(item.colorHex);
      this.mesh.setColorAt(i, this._color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
  }
}
