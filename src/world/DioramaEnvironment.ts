import * as THREE from 'three';
import { STAGE1_BUILDINGS } from '../data/buildings';
import { NORDHAFEN_STAGE1_SLOTS, type HarborSlotDef } from '../data/nordhafen';
import type { BuildingInstance, ThemePreference } from '../types/state';
import { GeometryBatcher } from './GeometryBatcher';
import type { OceanSurfaceHandle } from './OceanShader';

interface DiurnalKeyframe {
  t: number; // 0..1 across 720s
  sunAzimuth: number;
  sunElevation: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  bgColor: number;
  fogColor: number;
  waterShallow: number;
  waterMid: number;
  waterDeep: number;
  skyReflect: number;
  nightFactor: number;
}

// 12-Minute Diurnal Cycle: Crisp Morning -> Bright Midday -> Signature Golden Hour -> Illuminated Night -> Dawn
const DIURNAL_KEYFRAMES: readonly DiurnalKeyframe[] = [
  {
    // 0.00 — Crisp Nordic Morning (06:30)
    t: 0.0,
    sunAzimuth: 1.05,
    sunElevation: 0.42,
    sunColor: 0xffe6c2,
    sunIntensity: 1.65,
    hemiSky: 0xbce0f5,
    hemiGround: 0x6f7f78,
    hemiIntensity: 0.85,
    bgColor: 0xcbe3f2,
    fogColor: 0xd4e7f2,
    waterShallow: 0x2496a8,
    waterMid: 0x156582,
    waterDeep: 0x0d3d5c,
    skyReflect: 0x8cc3de,
    nightFactor: 0.0,
  },
  {
    // 0.25 — Bright Sunlit Midday (12:30)
    t: 0.25,
    sunAzimuth: 0.22,
    sunElevation: 0.92,
    sunColor: 0xfff8ea,
    sunIntensity: 2.05,
    hemiSky: 0xd2ecfc,
    hemiGround: 0x7b887d,
    hemiIntensity: 0.96,
    bgColor: 0xc7e4f6,
    fogColor: 0xd6eaf6,
    waterShallow: 0x269eb0,
    waterMid: 0x166d8c,
    waterDeep: 0x0d4060,
    skyReflect: 0x92cae4,
    nightFactor: 0.0,
  },
  {
    // 0.50 — Signature Golden Hour (18:30)
    t: 0.5,
    sunAzimuth: -0.95,
    sunElevation: 0.26,
    sunColor: 0xffb36b,
    sunIntensity: 1.85,
    hemiSky: 0xf4c79c,
    hemiGround: 0x5f5558,
    hemiIntensity: 0.78,
    bgColor: 0xe9bfa0,
    fogColor: 0xeac7aa,
    waterShallow: 0x1e8fa8,
    waterMid: 0x12567a,
    waterDeep: 0x0b2e4d,
    skyReflect: 0x6ea6c4,
    nightFactor: 0.28,
  },
  {
    // 0.65 — Blue Hour Twilight (21:30)
    t: 0.65,
    sunAzimuth: -1.35,
    sunElevation: 0.34,
    sunColor: 0x7e9fd4,
    sunIntensity: 0.68,
    hemiSky: 0x3b5882,
    hemiGround: 0x25303d,
    hemiIntensity: 0.56,
    bgColor: 0x1f3554,
    fogColor: 0x243b5c,
    waterShallow: 0x1a4c61,
    waterMid: 0x10334c,
    waterDeep: 0x091f36,
    skyReflect: 0x2c496e,
    nightFactor: 0.85,
  },
  {
    // 0.82 — Illuminated Harbor Night (01:30)
    t: 0.82,
    sunAzimuth: -0.35,
    sunElevation: 0.58,
    sunColor: 0x8fb2e6,
    sunIntensity: 0.55,
    hemiSky: 0x2b4368,
    hemiGround: 0x1a2533,
    hemiIntensity: 0.48,
    bgColor: 0x13243b,
    fogColor: 0x182c47,
    waterShallow: 0x154054,
    waterMid: 0x0c2840,
    waterDeep: 0x06182b,
    skyReflect: 0x1e3554,
    nightFactor: 1.0,
  },
  {
    // 0.94 — Nordic Dawn (05:00)
    t: 0.94,
    sunAzimuth: 1.35,
    sunElevation: 0.24,
    sunColor: 0xffc694,
    sunIntensity: 1.15,
    hemiSky: 0x9cb8d9,
    hemiGround: 0x4c5860,
    hemiIntensity: 0.68,
    bgColor: 0x8baec9,
    fogColor: 0x9dbdd4,
    waterShallow: 0x237e90,
    waterMid: 0x14526e,
    waterDeep: 0x0c324e,
    skyReflect: 0x82a7c4,
    nightFactor: 0.35,
  },
  {
    // 1.00 — Wrap smoothly to Crisp Morning
    t: 1.0,
    sunAzimuth: 1.05,
    sunElevation: 0.42,
    sunColor: 0xffe6c2,
    sunIntensity: 1.65,
    hemiSky: 0xbce0f5,
    hemiGround: 0x6f7f78,
    hemiIntensity: 0.85,
    bgColor: 0xcbe3f2,
    fogColor: 0xd4e7f2,
    waterShallow: 0x2496a8,
    waterMid: 0x156582,
    waterDeep: 0x0d3d5c,
    skyReflect: 0x8cc3de,
    nightFactor: 0.0,
  },
];

// Deterministic tiny PRNG for coastal hillside & pine placement
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _slotMat = new THREE.Matrix4();
const _slotPos = new THREE.Vector3();
const _slotQuat = new THREE.Quaternion();
const _slotScale = new THREE.Vector3();
const _slotColor = new THREE.Color();
const _sunPosVec = new THREE.Vector3();
const DINGHY_SPECS: ReadonlyArray<[number, number, number]> = [
  [-40.0, 4.5, 2.85],
  [40.0, 4.5, -2.75],
];

/**
 * Builds and animates the sunlit Nordhafen Zone 1 coastal amphitheater:
 * quay deck, stone wall, boardwalk, coastal road, granite breakwaters,
 * iconic striped lighthouse + night beam, instanced pines/bollards/lamps/props,
 * interactive build slot pads, and 12-minute diurnal lighting.
 */
export class DioramaEnvironment {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly slotPickMeshes: THREE.Mesh[] = [];

  private readonly scene: THREE.Scene;
  private readonly ocean: OceanSurfaceHandle;
  private readonly fog: THREE.Fog;

  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly villageGlowMaterial: THREE.MeshStandardMaterial;
  private readonly lampGlobeMaterial: THREE.MeshStandardMaterial;
  private readonly lighthouseLanternMat: THREE.MeshStandardMaterial;
  private readonly lighthouseBeamMat: THREE.ShaderMaterial;
  private readonly lighthouseBeamOpacityUniform: THREE.IUniform<number>;
  private readonly lighthouseBeamPivot: THREE.Group;

  // Animated environment elements (zero per-frame GC!)
  private readonly windTurbineRotors: THREE.Group[] = [];
  private readonly dinghyMesh: THREE.InstancedMesh;
  private readonly cloudMesh: THREE.InstancedMesh;
  private readonly cloudMat: THREE.MeshBasicMaterial;
  private readonly cloudStates: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    speed: number;
    ry: number;
  }> = [];
  private readonly _envMat4 = new THREE.Matrix4();
  private readonly _envPos = new THREE.Vector3();
  private readonly _envQuat = new THREE.Quaternion();
  private readonly _envScale = new THREE.Vector3();
  private readonly _envEuler = new THREE.Euler();

  private readonly slotFrameMesh: THREE.InstancedMesh;
  private readonly slotFillMesh: THREE.InstancedMesh;
  private readonly slotFrameMat: THREE.MeshBasicMaterial;
  private readonly slotFillMat: THREE.MeshBasicMaterial;

  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  private currentNightFactor = 0;

  constructor(scene: THREE.Scene, ocean: OceanSurfaceHandle) {
    this.scene = scene;
    this.ocean = ocean;
    this.group.name = 'nordhafen_environment';

    this.fog = new THREE.Fog(0xd4e7f2, 130, 360);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xcbe3f2);

    // Max 1 directional light + 1 hemisphere ambient light (strict 60 FPS iPad budget)
    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.85);
    this.sunLight.position.set(42, 62, 48);
    this.sunLight.castShadow = false;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.camera.left = -64;
    this.sunLight.shadow.camera.right = 64;
    this.sunLight.shadow.camera.top = 60;
    this.sunLight.shadow.camera.bottom = -60;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0xcbe8f8, 0x6f7d76, 0.88);
    this.scene.add(this.hemiLight);

    // Shared matte architectural PBR material for merged diorama terrain & props
    this.terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.05,
    });
    this.disposableMaterials.push(this.terrainMaterial);

    // Warm night-glowing windows for the hillside Hanseatic village & St. Nikolai church
    this.villageGlowMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0xffe09c,
      emissiveIntensity: 0.08,
      roughness: 0.25,
      metalness: 0.1,
    });
    this.disposableMaterials.push(this.villageGlowMaterial);

    this.lampGlobeMaterial = new THREE.MeshStandardMaterial({
      color: 0xffefc9,
      emissive: 0xffc66d,
      emissiveIntensity: 0.12,
      roughness: 0.3,
      metalness: 0.05,
    });
    this.disposableMaterials.push(this.lampGlobeMaterial);

    this.lighthouseLanternMat = new THREE.MeshStandardMaterial({
      color: 0xfff3cc,
      emissive: 0xffd57a,
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.disposableMaterials.push(this.lighthouseLanternMat);

    this.lighthouseBeamOpacityUniform = { value: 0.0 };
    this.lighthouseBeamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffe6a3) },
        uOpacity: this.lighthouseBeamOpacityUniform,
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vViewDir;

        void main() {
          // vUv.y = 1.0 at lantern apex -> 0.0 at open outer rim
          float longitudinal = pow(clamp(vUv.y, 0.0, 1.0), 1.8) * smoothstep(1.0, 0.94, vUv.y);
          float ndotv = abs(dot(normalize(vNormalWorld), normalize(vViewDir)));
          float edgeSoftness = pow(ndotv, 1.55);
          float alpha = longitudinal * edgeSoftness * uOpacity;
          gl_FragColor = vec4(uColor * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.disposableMaterials.push(this.lighthouseBeamMat);

    this.lighthouseBeamPivot = new THREE.Group();

    // 1. Static merged landscape, quay, boardwalk, road, breakwaters, lighthouse, beach cove & Hanseatic village (+1 emissive DC)
    this.buildStaticArchitecture();

    // 2. Lighthouse lantern glass & rotating additive volumetric beam (2 DC)
    this.buildLighthouseOptics();

    // 3. GPU-Instanced Nordic pine trees (1 DC) + Coastal deciduous oaks & bushes (1 DC)
    this.buildInstancedPines();
    this.buildInstancedOaks();

    // 4. GPU-Instanced cast-iron quay bollards (1 DC)
    this.buildInstancedBollards();

    // 5. GPU-Instanced dockside streetlamps (2 DC: posts + glowing globes)
    this.buildInstancedLamps();

    // 6. GPU-Instanced harbor crates & coastal road posts (1 DC)
    this.buildInstancedHarborProps();

    // 7. 2 gently bobbing moored wooden dinghies in quiet quay corners (1 DC)
    this.dinghyMesh = this.buildInstancedDinghies();

    // 8. 8 soft drifting low-poly coastal clouds across sky (1 DC)
    const cloudBundle = this.buildInstancedClouds();
    this.cloudMesh = cloudBundle.mesh;
    this.cloudMat = cloudBundle.mat;

    // 9. Interactive Build Slot Pads (2 DC: frames + subtle fills, + invisible pick colliders)
    const slotPads = this.buildSlotPads();
    this.slotFrameMesh = slotPads.frameMesh;
    this.slotFillMesh = slotPads.fillMesh;
    this.slotFrameMat = slotPads.frameMat;
    this.slotFillMat = slotPads.fillMat;

    this.scene.add(this.group);
    this.updateDiurnal(90, 'auto', 0);
  }

  public configureShadows(enabled: boolean, mapSize: number): void {
    this.sunLight.castShadow = enabled;
    if (enabled && this.sunLight.shadow.mapSize.width !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
  }

  public getNightFactor(): number {
    return this.currentNightFactor;
  }

  private buildStaticArchitecture(): void {
    const b = new GeometryBatcher();

    // --- A. Limestone Concrete Quay Deck (Y=2.0, X=-46..+46, Z=-34..0) ---
    // Deep watertight stone foundation down to Y=-2.8, top cleanly at Y=2.00
    b.addBox(92, 4.8, 34.0, 0xd8d4cc, { x: 0, y: -0.4, z: -17.0, shadeBottom: 0.14 });
    // Dark granite waterline plinth along Z=0 (wet tidal band reaching down to Y=-1.6)
    b.addBox(92.4, 2.6, 0.9, 0x6f7578, { x: 0, y: -0.3, z: -0.1, shadeBottom: 0.18 });
    // Crisp beveled granite coping stones along the quay wall edge
    b.addBox(92.6, 0.24, 0.85, 0xebe7df, { x: 0, y: 2.02, z: -0.35, shadeBottom: 0.05 });

    // --- B. Warm Weathered Wooden Boardwalk Promenade Strip (Z=-3.8..-0.7, Y=2.04) ---
    b.addBox(91.2, 0.08, 3.1, 0x9b7e5e, { x: 0, y: 2.04, z: -2.25, shadeBottom: 0.04 });
    // Subtle cross-plank accents along promenade
    for (let x = -42; x <= 42; x += 6) {
      b.addBox(0.18, 0.1, 3.12, 0x82684b, { x, y: 2.045, z: -2.25, shadeBottom: 0.02 });
    }
    // Pedestrian limestone apron strip behind boardwalk (strictly Z=-23.5..-4.0, clear of road!)
    b.addBox(91.4, 0.04, 19.4, 0xd2cec4, { x: 0, y: 2.01, z: -13.7, shadeBottom: 0.02 });

    // --- C. Coastal Asphalt Road (single non-overlapping strip with top cleanly at Y=2.02, Z=-31..-25) ---
    b.addBox(240, 0.02, 6.0, 0x454d56, { x: 0, y: 2.01, z: -28.0, shadeBottom: 0.02 });
    // Raised light-limestone curbstones bordering road centered at Y=2.06
    b.addBox(240, 0.12, 0.45, 0xcac6bd, { x: 0, y: 2.06, z: -24.78, shadeBottom: 0.05 });
    b.addBox(240, 0.12, 0.45, 0xcac6bd, { x: 0, y: 2.06, z: -31.22, shadeBottom: 0.05 });

    // --- D. Protective Granite Breakwater Arms + Sculpted Riprap Armor Boulders ---
    // West breakwater: (-46.2, -3) -> (-46.2, 40) -> (-34, 48)
    this.addBreakwaterSegment(b, -46.2, -3.0, -46.2, 40, 5.6, 2.32, -1);
    this.addBreakwaterSegment(b, -46.2, 40, -34, 48, 5.4, 2.32, -1);
    b.addCylinder(3.1, 4.1, 5.0, 10, 0x888b8d, { x: -34, y: -0.25, z: 48, shadeBottom: 0.18 });
    b.addCylinder(2.5, 2.7, 0.35, 10, 0xd6d2ca, { x: -34, y: 2.42, z: 48, shadeBottom: 0.04 });
    b.addCylinder(0.32, 0.38, 2.8, 8, 0xc93b2b, { x: -34, y: 3.9, z: 48, shadeBottom: 0.08 });
    b.addCylinder(0.45, 0.45, 0.45, 8, 0xf5f5f5, { x: -34, y: 5.3, z: 48, shadeBottom: 0.04 });

    // East breakwater: (46.2, -3) -> (46.2, 36) -> (32, 40)
    this.addBreakwaterSegment(b, 46.2, -3.0, 46.2, 36, 5.6, 2.32, 1);
    this.addBreakwaterSegment(b, 46.2, 36, 32, 40, 5.4, 2.32, 1);

    // --- D2. Quay Wall Dark-Iron Rescue Ladders, Benches, Planters, Ropes & Nordhafen Flagpole ---
    this.addQuayLifeDetails(b);

    // --- E. Iconic Red-and-White Striped Coastal Lighthouse at East Breakwater Tip (31, 40) ---
    const lx = 31;
    const lz = 40;
    b.addCylinder(4.0, 5.2, 5.4, 10, 0x808588, { x: lx, y: -0.15, z: lz, shadeBottom: 0.2 });
    b.addCylinder(3.4, 3.6, 0.4, 10, 0xdcd8d0, { x: lx, y: 2.65, z: lz, shadeBottom: 0.05 });
    b.addCylinder(2.05, 2.35, 2.2, 12, 0xd5d0c7, { x: lx, y: 3.95, z: lz, shadeBottom: 0.1 });
    const bands: Array<{ y: number; rTop: number; rBot: number; h: number; col: number }> = [
      { y: 5.95, rTop: 1.82, rBot: 2.02, h: 1.8, col: 0xf4f2ed },
      { y: 7.75, rTop: 1.64, rBot: 1.82, h: 1.8, col: 0xc83e2d },
      { y: 9.55, rTop: 1.46, rBot: 1.64, h: 1.8, col: 0xf4f2ed },
      { y: 11.35, rTop: 1.32, rBot: 1.46, h: 1.8, col: 0xc83e2d },
      { y: 12.95, rTop: 1.22, rBot: 1.32, h: 1.4, col: 0xf4f2ed },
    ];
    for (const band of bands) {
      b.addCylinder(band.rTop, band.rBot, band.h, 12, band.col, {
        x: lx,
        y: band.y,
        z: lz,
        shadeBottom: 0.06,
      });
    }
    b.addCylinder(1.75, 1.55, 0.35, 12, 0x3b4652, { x: lx, y: 13.75, z: lz, shadeBottom: 0.05 });
    b.addCylinder(1.72, 1.72, 0.45, 12, 0x2c3642, { x: lx, y: 14.1, z: lz, shadeBottom: 0.05 });
    b.addCone(1.38, 1.45, 12, 0xc83e2d, { x: lx, y: 16.25, z: lz, shadeBottom: 0.08 });
    b.addCylinder(0.08, 0.12, 0.9, 6, 0x2c3642, { x: lx, y: 17.2, z: lz, shadeBottom: 0 });

    // --- F. Rolling Coastal Hillside, Flanking Headlands & Cozy Sandy Beach Cove ---
    b.addBox(300, 4.6, 126, 0x7a9670, { x: 0, y: -0.3, z: -97.0, shadeBottom: 0.14 });
    // West shoulder (behind sandy beach cove: Z = -34..-8) + outer west headland (X = -142..-84)
    b.addBox(38, 4.58, 26, 0x859d78, { x: -65.0, y: -0.31, z: -21.0, shadeBottom: 0.15 });
    b.addBox(58, 4.58, 42, 0x859d78, { x: -113.0, y: -0.31, z: -13.0, shadeBottom: 0.15 });
    // East coastal shoulder flanking harbor deck
    b.addBox(95, 4.58, 42, 0x859d78, { x: 93.5, y: -0.31, z: -13.0, shadeBottom: 0.15 });

    // Cozy Golden Sandy Beach Cove west of West Breakwater (X = -50..-84, Z = -8..+10) with 4 Strandkörbe!
    this.addSandyBeachCove(b);

    // Rocky granite coastal cliff edges anchored deeply down to Y=-2.6 (zero floating edges!)
    const cliffBlocks: Array<[number, number, number, number, number, number, number]> = [
      [-94, 3.9, 10, 24, 6.5, 18, -0.16],
      [-114, 5.1, 14, 34, 7.7, 24, 0.12],
      [58, 3.0, 6, 22, 5.6, 16, -0.14],
      [78, 3.7, 11, 28, 6.3, 20, 0.2],
      [108, 5.1, 14, 38, 7.7, 24, -0.11],
    ];
    for (const [x, topY, z, w, h, d, ry] of cliffBlocks) {
      const centerY = topY - h * 0.5;
      b.addBox(w, h, d, 0x8e928f, { x, y: centerY, z, ry, shadeBottom: 0.2 });
      b.addBox(w * 0.88, 1.0, d * 0.86, 0x74906a, { x, y: topY + 0.35, z, ry, shadeBottom: 0.08 });
    }

    // Sculpted rolling Nordic terraced hills positioned strictly north of the coastal road (z + rBot <= -35)
    const hillMounds: Array<[number, number, number, number, number, number]> = [
      [-64, -64, 12, 24, 11.5, 0x6f8d68],
      [-30, -66, 15, 26, 10.5, 0x7a9670],
      [4, -68, 16, 28, 12.8, 0x6b8964],
      [38, -65, 14, 25, 11.0, 0x77946e],
      [72, -62, 13, 24, 12.2, 0x6e8b67],
      [-94, -58, 11, 20, 9.8, 0x73906a],
      [94, -58, 12, 20, 10.2, 0x73906a],
      [-80, -96, 22, 46, 21.0, 0x5f7d5d],
      [-20, -104, 28, 56, 24.5, 0x5a7859],
      [46, -100, 26, 52, 22.5, 0x607e5e],
      [104, -92, 22, 44, 19.5, 0x5c795a],
    ];
    for (const [x, z, rTop, rBot, h, col] of hillMounds) {
      b.addCylinder(rTop, rBot, h, 8, col, {
        x,
        y: 2.0 + h * 0.5 - 0.8,
        z,
        ry: (x * 0.13) % Math.PI,
        shadeBottom: 0.16,
      });
    }

    // --- G. Picturesque Hanseatic Coastal Village, St. Nikolai Church & 3 Distant Wind Turbines ---
    const villageGlow = new GeometryBatcher();
    this.addHanseaticVillageAndTurbines(b, villageGlow, hillMounds);

    const geom = b.build();
    this.disposableGeometries.push(geom);

    const terrainMesh = new THREE.Mesh(geom, this.terrainMaterial);
    terrainMesh.name = 'nordhafen_static_terrain';
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = true;
    this.group.add(terrainMesh);

    if (!villageGlow.isEmpty()) {
      const vGlowGeom = villageGlow.build();
      this.disposableGeometries.push(vGlowGeom);
      const vGlowMesh = new THREE.Mesh(vGlowGeom, this.villageGlowMaterial);
      vGlowMesh.name = 'hanseatic_village_windows';
      this.group.add(vGlowMesh);
    }

    // Crisp dashed white road markings at Y=2.04 with polygonOffset (zero Z-fighting at any zoom!)
    const laneBatch = new GeometryBatcher();
    for (let x = -108; x <= 108; x += 7.5) {
      laneBatch.addBox(3.4, 0.01, 0.22, 0xf2f4f6, { x, y: 2.04, z: -28.0, shadeBottom: 0 });
    }
    const laneGeom = laneBatch.build();
    const laneMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.disposableGeometries.push(laneGeom);
    this.disposableMaterials.push(laneMat);
    const laneMesh = new THREE.Mesh(laneGeom, laneMat);
    laneMesh.name = 'coastal_road_markings';
    laneMesh.receiveShadow = true;
    this.group.add(laneMesh);
  }

  private sampleHillHeight(
    x: number,
    z: number,
    mounds: Array<[number, number, number, number, number, number]>,
  ): number {
    let y = 2.0;
    for (const [mx, mz, rTop, rBot, h] of mounds) {
      const d = Math.hypot(x - mx, z - mz);
      if (d < rBot) {
        const t = d <= rTop ? 1.0 : (rBot - d) / Math.max(0.001, rBot - rTop);
        y = Math.max(y, 1.2 + h * t);
      }
    }
    return y;
  }

  private addQuayLifeDetails(b: GeometryBatcher): void {
    // 1. Dark-iron vertical rescue ladders recessed cleanly along quay wall face (strictly between berths!)
    for (const lx of [-39.0, -18.0, 0.0, 18.0, 39.0]) {
      b.addBox(0.07, 2.35, 0.08, 0x222930, { x: lx - 0.26, y: 0.95, z: 0.08 });
      b.addBox(0.07, 2.35, 0.08, 0x222930, { x: lx + 0.26, y: 0.95, z: 0.08 });
      for (let ry = 0.25; ry <= 1.95; ry += 0.34) {
        b.addBox(0.54, 0.055, 0.06, 0x2a333d, { x: lx, y: ry, z: 0.1 });
      }
    }

    // 2. Wooden promenade benches with armrests facing seaward (Z = -3.3, clear of strollers at Z=-2.6..-1.7!)
    for (const bx of [-35.0, -19.0, -3.5, 3.5, 19.0, 35.0]) {
      b.addBox(1.85, 0.1, 0.55, 0x9c7248, { x: bx, y: 2.52, z: -3.3 }); // seat
      b.addBox(1.85, 0.42, 0.1, 0x8f663e, { x: bx, y: 2.8, z: -3.56, rx: -0.14 }); // backrest
      b.addBox(0.1, 0.5, 0.52, 0x2a333c, { x: bx - 0.82, y: 2.32, z: -3.3 }); // leg L
      b.addBox(0.1, 0.5, 0.52, 0x2a333c, { x: bx + 0.82, y: 2.32, z: -3.3 }); // leg R
      b.addBox(0.1, 0.08, 0.56, 0x2a333c, { x: bx - 0.88, y: 2.74, z: -3.3 }); // armrest L
      b.addBox(0.1, 0.08, 0.56, 0x2a333c, { x: bx + 0.88, y: 2.74, z: -3.3 }); // armrest R
    }

    // 3. Wooden flower planter boxes with blooming coastal shrubs along north boardwalk edge (Z = -4.35)
    const flowerCols = [0xd94848, 0xf2b705, 0xe87a90, 0x5ba3d9, 0xd94848];
    const planterXs = [-31.0, -15.0, 0.0, 15.0, 31.0];
    for (let i = 0; i < planterXs.length; i++) {
      const px = planterXs[i]!;
      b.addBox(1.65, 0.52, 0.72, 0x7c5c3e, { x: px, y: 2.28, z: -4.35 });
      b.addBox(1.75, 0.08, 0.8, 0x9b7856, { x: px, y: 2.54, z: -4.35 });
      b.addSphere(0.36, 7, 5, 0x3e704c, { x: px - 0.35, y: 2.76, z: -4.35 });
      b.addSphere(0.34, 7, 5, 0x4b8059, { x: px + 0.32, y: 2.74, z: -4.35 });
      b.addSphere(0.16, 6, 4, flowerCols[i] ?? 0xd94848, { x: px - 0.32, y: 3.04, z: -4.3 });
      b.addSphere(0.15, 6, 4, 0xf7f2e8, { x: px + 0.34, y: 3.0, z: -4.35 });
    }

    // 4. Coiled mooring ropes & weathered wooden dockside barrels along quay coping (Z = -1.1)
    for (const rx of [-36.5, -18.5, 0.5, 18.5, 36.5]) {
      b.addTorus(0.28, 0.08, 6, 10, 0xc9b186, { x: rx, y: 2.14, z: -1.08, rx: Math.PI * 0.5 });
      b.addCylinder(0.24, 0.22, 0.62, 8, 0x7d5a3b, { x: rx + 0.65, y: 2.36, z: -1.12 });
    }

    // 5. Central Promenade Nordhafen Flagpole at (0, 2, -5.4) with maritime banner
    b.addCylinder(0.45, 0.55, 0.36, 8, 0xd8d4cc, { x: 0, y: 2.18, z: -5.4 });
    b.addCylinder(0.06, 0.11, 7.8, 8, 0xf2f4f6, { x: 0, y: 6.1, z: -5.4 });
    b.addSphere(0.15, 6, 4, 0xd9a838, { x: 0, y: 10.05, z: -5.4 });
    b.addBox(1.9, 0.85, 0.06, 0x165b8c, { x: 0.98, y: 9.25, z: -5.4 });
    b.addBox(1.9, 0.24, 0.08, 0xf5f7f9, { x: 0.98, y: 9.25, z: -5.4 });
  }

  private addSandyBeachCove(b: GeometryBatcher): void {
    // Organic sculpted sandy beach cove west of West Breakwater (X = -49..-84, Z = -10..+10)
    // Layered tapered sandy dune berm creating a soft natural shoreline curve against the grass
    b.addBox(34, 3.8, 7.6, 0xe6d2a2, { x: -66.5, y: -0.35, z: -4.2, shadeBottom: 0.08 });
    // Sculpted overlapping sandy dune mounds softening the northern grass-to-sand border
    const duneBerms: Array<[number, number, number, number, number]> = [
      // [x, z, rTop, rBot, h]
      [-53.5, -7.8, 3.2, 6.2, 2.35],
      [-60.5, -8.5, 4.0, 7.4, 2.55],
      [-68.0, -8.2, 4.4, 8.0, 2.65],
      [-75.5, -7.6, 3.8, 7.2, 2.5],
      [-82.0, -5.8, 3.4, 6.4, 2.45],
    ];
    for (const [dx, dz, rTop, rBot, h] of duneBerms) {
      b.addCylinder(rTop, rBot, h, 8, 0xe8d6aa, { x: dx, y: 0.95 + h * 0.35, z: dz, shadeBottom: 0.06 });
    }
    // Gentle sloping sand foreshore dipping smoothly beneath the turquoise water (Z = -1..+10)
    b.addBox(34, 2.2, 12.2, 0xdec792, { x: -66.5, y: -0.22, z: 4.4, rx: 0.175, shadeBottom: 0.08 });
    // Softly curving sandbars at east & west cove edges
    b.addCylinder(5.2, 7.6, 1.4, 8, 0xdec792, { x: -53.5, y: 0.3, z: 2.8, shadeBottom: 0.06 });
    b.addCylinder(5.8, 8.4, 1.5, 8, 0xdec792, { x: -79.5, y: 0.35, z: 2.2, shadeBottom: 0.06 });
    // Wet golden shoreline sand shelf extending softly underwater
    b.addBox(36, 0.6, 5.5, 0xcab17c, { x: -66.5, y: -0.28, z: 10.2, shadeBottom: 0.04 });

    // Continuous timber plank dune walkway with low wooden posts & rope handrails
    // connecting flush from the West quay/road promenade (-46.5, -10.4, Y=2.04) down onto the sand (-55, -2.4, Y=1.55)!
    // 1. Horizontal boardwalk connector running west off the quay promenade
    b.addBox(9.2, 0.2, 2.2, 0x9b7e5e, { x: -50.8, y: 2.04, z: -10.4 });
    b.addBox(9.2, 1.6, 2.0, 0x735b43, { x: -50.8, y: 1.2, z: -10.4 });
    // 2. Dune landing deck turning south toward the beach
    b.addBox(2.5, 0.24, 2.6, 0x9b7e5e, { x: -54.8, y: 2.04, z: -9.8 });
    // 3. Unbroken inclined timber plank walkway descending smoothly onto the golden beach
    b.addBox(2.35, 0.2, 6.8, 0xa28362, { x: -54.8, y: 1.76, z: -5.4, rx: 0.085 });
    for (let pz = -8.4; pz <= -2.4; pz += 1.0) {
      const py = 2.02 - ((pz + 8.4) / 6.0) * 0.44;
      b.addBox(2.38, 0.06, 0.12, 0x7a6045, { x: -54.8, y: py + 0.1, z: pz });
    }
    // Low timber handrail posts & coastal rope rail along both sides of the dune walkway
    for (const side of [-1.14, 1.14]) {
      for (const pz of [-9.4, -7.2, -5.0, -2.8]) {
        const py = 2.04 - Math.max(0, (pz + 8.6) / 6.0) * 0.44;
        b.addBox(0.13, 0.96, 0.13, 0x6f563d, { x: -54.8 + side, y: py + 0.42, z: pz });
      }
      b.addBox(0.08, 0.08, 6.8, 0xcab38b, { x: -54.8 + side, y: 2.48, z: -5.8, rx: 0.085 });
    }

    // Charming Red-and-White Striped Wooden Beach / Lifeguard Cabin on the upper western dune!
    const kx = -78.2;
    const kz = -6.4;
    const ky = 2.15;
    // Short timber beach pilings sunk solidly into the sand dune
    for (const px of [-1.4, 1.4]) {
      for (const pz of [-1.1, 1.1]) {
        b.addCylinder(0.11, 0.13, 1.8, 6, 0x6e543c, { x: kx + px, y: ky - 0.55, z: kz + pz });
      }
    }
    // Veranda deck & red-and-white striped cabin walls
    b.addBox(3.4, 0.18, 3.3, 0xa17f5a, { x: kx, y: ky + 0.25, z: kz + 0.25, ry: 0.18 });
    b.addBox(3.1, 2.25, 2.4, 0xf4f1ea, { x: kx, y: ky + 1.45, z: kz - 0.1, ry: 0.18 });
    b.addBox(3.16, 0.48, 2.46, 0xc93b2b, { x: kx, y: ky + 0.95, z: kz - 0.1, ry: 0.18 });
    b.addBox(3.16, 0.42, 2.46, 0xc93b2b, { x: kx, y: ky + 2.0, z: kz - 0.1, ry: 0.18 });
    b.addGableRoof(3.55, 1.15, 2.85, 0x3f4e5c, { x: kx, y: ky + 2.58, z: kz - 0.1, ry: 0.18 });
    // Cabin service window & red safety flag
    b.addBox(1.4, 0.78, 0.14, 0x1e364f, { x: kx + 0.2, y: ky + 1.55, z: kz + 1.12, ry: 0.18 });
    b.addCylinder(0.05, 0.06, 2.8, 6, 0xf2f4f6, { x: kx + 1.65, y: ky + 2.2, z: kz + 1.1 });
    b.addBox(0.85, 0.45, 0.05, 0xc93b2b, { x: kx + 2.08, y: ky + 3.32, z: kz + 1.1 });

    // 4 Colorful Striped North-Sea Strandkörbe (hooded wicker beach chairs) facing the turquoise cove!
    const chairs: Array<[number, number, number, number]> = [
      [-58.5, -2.0, 0x1b4f7a, 0.18],
      [-64.0, -1.5, 0xc84b36, 0.06],
      [-69.8, -1.8, 0x1d7a8c, -0.08],
      [-75.2, -2.6, 0xd49a2a, -0.2],
    ];
    for (const [cx, cz, col, ry] of chairs) {
      b.addBox(1.55, 0.58, 1.05, 0xd4bd94, { x: cx, y: 1.88, z: cz, ry });
      b.addBox(1.58, 1.25, 0.22, col, { x: cx, y: 2.7, z: cz - 0.42, ry });
      b.addBox(0.18, 1.25, 1.0, 0xd4bd94, { x: cx - 0.72, y: 2.7, z: cz, ry });
      b.addBox(0.18, 1.25, 1.0, 0xd4bd94, { x: cx + 0.72, y: 2.7, z: cz, ry });
      b.addBox(1.62, 0.18, 1.15, col, { x: cx, y: 3.34, z: cz, ry });
      b.addBox(0.55, 0.2, 1.17, 0xf7f5ef, { x: cx, y: 3.35, z: cz, ry });
      b.addBox(1.26, 0.18, 0.72, 0xf7f5ef, { x: cx, y: 2.2, z: cz + 0.06, ry });
    }

    // Smoothed coastal pebbles & weathered silver driftwood logs along the sand cove
    const pebbles: Array<[number, number, number]> = [
      [-52.0, 1.8, 0.48], [-59.2, 2.4, 0.36], [-66.5, 2.6, 0.42],
      [-73.0, 2.2, 0.52], [-80.5, 1.4, 0.62], [-82.5, -0.8, 0.55],
    ];
    for (const [px, pz, r] of pebbles) {
      b.addSphere(r, 6, 5, 0x9b9e9c, { x: px, y: 1.05, z: pz, sx: 1.35, sy: 0.52, sz: 1.1 });
    }
    b.addCylinder(0.16, 0.22, 3.2, 6, 0x9b8f80, { x: -61.5, y: 1.48, z: 0.6, rz: Math.PI * 0.5, ry: 0.25 });
    b.addCylinder(0.14, 0.19, 2.6, 6, 0xa39788, { x: -72.8, y: 1.45, z: 0.9, rz: Math.PI * 0.5, ry: -0.32 });

    // Rich clusters of coastal marram dune grass tufts softening the entire grass-to-sand berm
    const tufts: Array<[number, number]> = [
      [-50.5, -6.5], [-52.2, -7.8], [-57.5, -7.4], [-59.8, -8.8], [-62.5, -7.6],
      [-65.2, -8.5], [-68.0, -7.2], [-70.8, -8.6], [-73.5, -7.5], [-76.2, -8.4],
      [-80.8, -5.2], [-82.4, -2.6], [-83.2, 0.4], [-51.0, -3.5],
    ];
    for (let i = 0; i < tufts.length; i++) {
      const [tx, tz] = tufts[i]!;
      const colA = i % 2 === 0 ? 0x628756 : 0x739662;
      const colB = i % 2 === 0 ? 0x7fa16d : 0x5d8252;
      b.addCone(0.65, 0.98, 6, colA, { x: tx, y: 2.18, z: tz });
      b.addCone(0.48, 0.78, 6, colB, { x: tx + 0.52, y: 2.1, z: tz + 0.28 });
    }
  }

  private addHanseaticVillageAndTurbines(
    b: GeometryBatcher,
    g: GeometryBatcher,
    mounds: Array<[number, number, number, number, number, number]>,
  ): void {
    // 1. Winding Cobblestone Village Lane climbing smoothly from coastal road to St. Nikolai Church Plaza!
    const laneWaypoints: Array<[number, number]> = [
      [-8, -31.8], [-9.5, -35.5], [-11.5, -39.5], [-13.5, -43.5],
      [-15.2, -47.5], [-16.0, -51.5], [-16.0, -55.2],
    ];
    const branchWaypoints: Array<[number, number]> = [
      [-11.5, -39.5], [-6.5, -42.5], [-1.0, -45.2], [5.5, -46.8],
      [12.5, -47.2], [19.5, -47.5], [26.5, -48.0], [34.0, -47.5],
    ];
    const addCobbleSegment = (ax: number, az: number, bx: number, bz: number, roadW: number) => {
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const len = Math.hypot(bx - ax, bz - az) + 0.85;
      const ry = Math.atan2(bx - ax, bz - az);
      const yA = this.sampleHillHeight(ax, az, mounds);
      const yB = this.sampleHillHeight(bx, bz, mounds);
      const midY = (yA + yB) * 0.5 + 0.08;
      const pitch = Math.atan2(yA - yB, Math.max(0.1, Math.hypot(bx - ax, bz - az)));
      // Cobblestone road deck + deep sunk stone curb embankment (zero z-fighting or floating!)
      b.addBox(roadW, 2.3, len, 0x9b9891, { x: mx, y: midY - 1.15, z: mz, ry, rx: pitch, shadeBottom: 0.14 });
      b.addBox(roadW - 0.45, 0.12, len, 0xb2afa7, { x: mx, y: midY + 0.04, z: mz, ry, rx: pitch, shadeBottom: 0.04 });
    };
    for (let i = 0; i < laneWaypoints.length - 1; i++) {
      const a = laneWaypoints[i]!;
      const c = laneWaypoints[i + 1]!;
      addCobbleSegment(a[0], a[1], c[0], c[1], 3.3);
    }
    for (let i = 0; i < branchWaypoints.length - 1; i++) {
      const a = branchWaypoints[i]!;
      const c = branchWaypoints[i + 1]!;
      addCobbleSegment(a[0], a[1], c[0], c[1], 2.7);
    }

    // 2. 14 Charming North-German Brick & Half-Timbered Coastal Cottages with organic yaw & cozy gardens!
    const cottages: Array<{
      x: number;
      z: number;
      w: number;
      h: number;
      d: number;
      ry: number;
      wall: number;
      roof: number;
      halfTimber: boolean;
      garden?: 'hedge' | 'stone' | 'shed';
    }> = [
      // Lower coastal terrace (Z = -42..-51) with natural ±6°..±18° village angles
      { x: -64, z: -43, w: 6.4, h: 3.3, d: 4.8, ry: 0.24, wall: 0xb85d43, roof: 0xc25b3d, halfTimber: false, garden: 'hedge' },
      { x: -49, z: -44, w: 5.8, h: 3.1, d: 4.6, ry: 0.16, wall: 0xf0eadf, roof: 0x3d4b57, halfTimber: true, garden: 'shed' },
      { x: -35, z: -43, w: 6.2, h: 3.2, d: 4.6, ry: -0.14, wall: 0xe6c88a, roof: 0xb85337, halfTimber: false, garden: 'stone' },
      { x: -21, z: -42, w: 5.6, h: 3.0, d: 4.4, ry: 0.18, wall: 0xb4563d, roof: 0x455361, halfTimber: false, garden: 'hedge' },
      { x: -3, z: -41, w: 6.3, h: 3.3, d: 4.6, ry: -0.22, wall: 0x58768c, roof: 0xc45c3e, halfTimber: true, garden: 'stone' },
      { x: 14, z: -42, w: 6.0, h: 3.2, d: 4.6, ry: 0.2, wall: 0xf2ede4, roof: 0xc25b3d, halfTimber: true, garden: 'shed' },
      { x: 30, z: -43, w: 6.4, h: 3.3, d: 4.8, ry: -0.24, wall: 0xb85d43, roof: 0x3f4e5c, halfTimber: false, garden: 'hedge' },
      { x: 48, z: -43, w: 5.8, h: 3.0, d: 4.5, ry: -0.28, wall: 0xe8d09a, roof: 0xc45c3e, halfTimber: false, garden: 'stone' },
      { x: 64, z: -45, w: 6.2, h: 3.2, d: 4.7, ry: -0.31, wall: 0xf1ece2, roof: 0x455361, halfTimber: true, garden: 'shed' },
      // Upper hillside village ridge (Z = -56..-66)
      { x: -56, z: -58, w: 6.8, h: 3.5, d: 5.0, ry: 0.26, wall: 0xf0eadf, roof: 0xc25b3d, halfTimber: true, garden: 'hedge' },
      { x: -34, z: -61, w: 6.2, h: 3.3, d: 4.8, ry: 0.15, wall: 0xb85d43, roof: 0x42515e, halfTimber: false, garden: 'stone' },
      { x: 4, z: -61, w: 7.0, h: 3.6, d: 5.0, ry: -0.13, wall: 0xe6c88a, roof: 0xc45c3e, halfTimber: false, garden: 'hedge' },
      { x: 24, z: -58, w: 6.2, h: 3.3, d: 4.6, ry: -0.21, wall: 0x5c7a90, roof: 0xb85337, halfTimber: true, garden: 'shed' },
      { x: 44, z: -59, w: 6.5, h: 3.4, d: 4.8, ry: -0.27, wall: 0xb85d43, roof: 0x3e4d59, halfTimber: false, garden: 'stone' },
    ];

    for (const c of cottages) {
      const baseY = this.sampleHillHeight(c.x, c.z, mounds);
      const sinR = Math.sin(c.ry);
      const cosR = Math.cos(c.ry);

      // Deep stone foundation plinth sunk 5.8m straight down into hillside (zero hovering downhill corners!)
      b.addBox(c.w + 0.6, 6.0, c.d + 0.6, 0x9b9992, { x: c.x, y: baseY - 2.8, z: c.z, ry: c.ry });
      // Main cottage body
      b.addBox(c.w, c.h, c.d, c.wall, { x: c.x, y: baseY + c.h * 0.5 + 0.15, z: c.z, ry: c.ry });
      if (c.halfTimber) {
        b.addBox(c.w + 0.12, 0.2, c.d + 0.12, 0x4d3a2a, { x: c.x, y: baseY + c.h * 0.55, z: c.z, ry: c.ry });
        b.addBox(c.w + 0.12, 0.2, c.d + 0.12, 0x4d3a2a, { x: c.x, y: baseY + c.h + 0.1, z: c.z, ry: c.ry });
      }
      const roofY = baseY + c.h + 0.15;
      b.addGableRoof(c.w + 0.55, 2.15, c.d + 0.55, c.roof, { x: c.x, y: roofY, z: c.z, ry: c.ry });
      const dormZ = c.d * 0.24;
      b.addBox(1.5, 0.95, 1.25, 0xf4f2ec, {
        x: c.x + sinR * dormZ,
        y: roofY + 0.85,
        z: c.z + cosR * dormZ,
        ry: c.ry,
      });
      b.addGableRoof(1.68, 0.55, 1.4, c.roof, {
        x: c.x + sinR * dormZ,
        y: roofY + 1.32,
        z: c.z + cosR * dormZ,
        ry: c.ry,
      });
      const chimLocalX = -c.w * 0.28;
      const chimLocalZ = -c.d * 0.18;
      b.addBox(0.68, 1.85, 0.68, 0x8f4430, {
        x: c.x + cosR * chimLocalX + sinR * chimLocalZ,
        y: roofY + 1.65,
        z: c.z - sinR * chimLocalX + cosR * chimLocalZ,
        ry: c.ry,
      });

      // Cozy garden hedge wall, low stone wall, or tiny red-brick garden shed beside cottages!
      if (c.garden === 'hedge' || c.garden === 'stone') {
        const gDist = c.d * 0.5 + 1.6;
        const gCol = c.garden === 'hedge' ? 0x3e6e48 : 0xa3a098;
        const gx = c.x + sinR * gDist;
        const gz = c.z + cosR * gDist;
        const gy = this.sampleHillHeight(gx, gz, mounds);
        b.addBox(c.w + 1.2, 1.4, 0.45, gCol, { x: gx, y: gy - 0.1, z: gz, ry: c.ry });
      } else if (c.garden === 'shed') {
        const sOffsetX = c.w * 0.5 + 1.65;
        const sx = c.x + cosR * sOffsetX;
        const sz = c.z - sinR * sOffsetX;
        const sy = this.sampleHillHeight(sx, sz, mounds);
        b.addBox(2.2, 3.0, 2.0, 0x9b9992, { x: sx, y: sy - 1.4, z: sz, ry: c.ry });
        b.addBox(2.0, 1.85, 1.8, 0xa8523b, { x: sx, y: sy + 0.95, z: sz, ry: c.ry });
        b.addGableRoof(2.25, 0.8, 2.0, 0x455361, { x: sx, y: sy + 1.88, z: sz, ry: c.ry });
      }

      const frontDist = c.d * 0.5 + 0.06;
      for (const wx of [-c.w * 0.26, c.w * 0.26]) {
        g.addBox(1.0, 0.95, 0.12, 0xffe09c, {
          x: c.x + cosR * wx + sinR * frontDist,
          y: baseY + c.h * 0.56,
          z: c.z - sinR * wx + cosR * frontDist,
          ry: c.ry,
          shadeBottom: 0,
        });
      }
    }

    // 3. Iconic White-and-Brick St. Nikolai Church + Sculpted Cobblestone Church Forecourt Plaza!
    const chX = -16;
    const chZ = -58;
    const chY = this.sampleHillHeight(chX, chZ, mounds);
    // Broad cobblestone church forecourt plaza sunk deeply (-4.5m) into hillside crest
    b.addCylinder(8.8, 9.6, 5.2, 10, 0xa6a29a, { x: chX, y: chY - 2.35, z: chZ + 1.2, shadeBottom: 0.15 });
    b.addCylinder(8.4, 8.5, 0.18, 10, 0xc2beb6, { x: chX, y: chY + 0.28, z: chZ + 1.2, shadeBottom: 0.04 });
    // Low stone churchyard parapet flanking forecourt + tiny wooden bench
    b.addBox(4.2, 0.72, 0.45, 0xb8b4ac, { x: chX - 4.8, y: chY + 0.65, z: chZ + 7.2, ry: 0.35 });
    b.addBox(4.2, 0.72, 0.45, 0xb8b4ac, { x: chX + 4.8, y: chY + 0.65, z: chZ + 7.2, ry: -0.35 });
    b.addBox(1.8, 0.45, 0.52, 0x8f663e, { x: chX + 3.4, y: chY + 0.58, z: chZ + 5.6, ry: -0.25 });
    // Whitewashed & brick-trimmed church nave
    b.addBox(9.2, 4.6, 5.8, 0xf2efe8, { x: chX + 1.2, y: chY + 2.6, z: chZ });
    b.addGableRoof(9.8, 2.9, 6.4, 0x3b4956, { x: chX + 1.2, y: chY + 4.9, z: chZ });
    // Tall square Hanseatic red-brick bell tower on west end
    const twX = chX - 3.6;
    b.addBox(4.2, 10.6, 4.2, 0xb2543b, { x: twX, y: chY + 5.6, z: chZ });
    b.addBox(4.5, 0.35, 4.5, 0xf2efe8, { x: twX, y: chY + 10.95, z: chZ });
    // Tall iconic copper-green patina spire (#3B8273) & gilded weathercock finial
    b.addCone(2.65, 9.2, 8, 0x3b8273, { x: twX, y: chY + 15.65, z: chZ });
    b.addCylinder(0.08, 0.1, 1.4, 6, 0xd9a838, { x: twX, y: chY + 20.6, z: chZ });
    // Glowing arched belfry & nave windows at night
    for (const nx of [-1.2, 1.2, 3.6]) {
      g.addBox(0.95, 1.85, 0.14, 0xffe4a8, { x: chX + nx, y: chY + 2.8, z: chZ + 2.95, shadeBottom: 0 });
    }
    g.addBox(1.15, 2.1, 0.16, 0xffe4a8, { x: twX, y: chY + 8.6, z: chZ + 2.14, shadeBottom: 0 });
    g.addBox(0.16, 2.1, 1.15, 0xffe4a8, { x: twX - 2.14, y: chY + 8.6, z: chZ, shadeBottom: 0 });
    g.addBox(0.16, 2.1, 1.15, 0xffe4a8, { x: twX + 2.14, y: chY + 8.6, z: chZ, shadeBottom: 0 });

    // 4. 3 Distant Modern Hilltop Wind Turbines with sleek white towers + smoothly rotating 3-blade rotors!
    const turbines: Array<[number, number, number]> = [
      [-74, -76, 0.28],
      [68, -74, -0.22],
      [88, -64, -0.32],
    ];
    const rotorBatch = new GeometryBatcher();
    rotorBatch.addCone(0.65, 1.4, 8, 0xf4f6f8, { z: 0.55, rx: Math.PI * 0.5 });
    for (let k = 0; k < 3; k++) {
      const ang = (k * Math.PI * 2) / 3;
      const bladeLen = 9.2;
      const bx = Math.sin(ang) * (bladeLen * 0.5);
      const by = Math.cos(ang) * (bladeLen * 0.5);
      rotorBatch.addBox(0.52, bladeLen, 0.16, 0xf7f9fb, { x: bx, y: by, z: 0.1, rz: -ang });
      const tx = Math.sin(ang) * (bladeLen - 0.85);
      const ty = Math.cos(ang) * (bladeLen - 0.85);
      rotorBatch.addBox(0.42, 1.65, 0.18, 0xc93b2b, { x: tx, y: ty, z: 0.1, rz: -ang });
    }
    const rotorGeom = rotorBatch.build();
    this.disposableGeometries.push(rotorGeom);

    for (let i = 0; i < turbines.length; i++) {
      const [tx, tz, yaw] = turbines[i]!;
      const ty = this.sampleHillHeight(tx, tz, mounds);
      const towerH = 22.0;
      b.addCylinder(2.1, 2.6, 5.5, 8, 0xb8b5ae, { x: tx, y: ty - 2.3, z: tz });
      b.addCylinder(0.55, 1.15, towerH, 10, 0xf2f4f6, { x: tx, y: ty + towerH * 0.5, z: tz });
      b.addBox(1.5, 1.5, 3.1, 0xe8edf2, { x: tx, y: ty + towerH + 0.35, z: tz, ry: yaw });

      const hubPivot = new THREE.Group();
      const hubOffset = 1.65;
      hubPivot.position.set(
        tx + Math.sin(yaw) * hubOffset,
        ty + towerH + 0.35,
        tz + Math.cos(yaw) * hubOffset,
      );
      hubPivot.rotation.y = yaw;

      const spinGroup = new THREE.Group();
      const rotorMesh = new THREE.Mesh(rotorGeom, this.terrainMaterial);
      spinGroup.add(rotorMesh);
      spinGroup.rotation.z = i * 1.1;
      hubPivot.add(spinGroup);
      this.group.add(hubPivot);
      this.windTurbineRotors.push(spinGroup);
    }
  }

  private addBreakwaterSegment(
    b: GeometryBatcher,
    ax: number,
    az: number,
    bx: number,
    bz: number,
    width: number,
    topY: number,
    seawardSide: -1 | 1,
  ): void {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    const ry = Math.atan2(dx, dz);

    // Lower granite rubble base anchored solidly down to Y=-2.8 (zero floating base!)
    b.addBox(width + 1.6, 4.2, len + 1.2, 0x7b8083, {
      x: midX,
      y: -0.7,
      z: midZ,
      ry,
      shadeBottom: 0.2,
    });
    // Mid sloped armor stones
    b.addBox(width, 1.15, len + 0.5, 0x919597, {
      x: midX,
      y: 1.52,
      z: midZ,
      ry,
      shadeBottom: 0.12,
    });
    // Crisp limestone concrete walkway cap (top strictly at topY)
    b.addBox(width * 0.68, 0.36, len + 0.3, 0xd8d4cc, {
      x: midX,
      y: topY - 0.18,
      z: midZ,
      ry,
      shadeBottom: 0.04,
    });

    // Rugged sculpted granite riprap armor boulders lining the outer seaward slope (0 extra DCs!)
    const normX = (dz / Math.max(0.001, len)) * seawardSide;
    const normZ = (-dx / Math.max(0.001, len)) * seawardSide;
    const steps = Math.max(3, Math.floor(len / 3.8));
    const boulderCols = [0x6e7377, 0x808589, 0x8c9093, 0x767b7f];
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = ax + dx * t + normX * (width * 0.5 + 0.75 + (i % 2) * 0.35);
      const sz = az + dz * t + normZ * (width * 0.5 + 0.75 + (i % 2) * 0.35);
      const bw = 1.6 + (i % 3) * 0.45;
      const bh = 1.5 + ((i + 1) % 3) * 0.42;
      const bd = 1.8 + (i % 2) * 0.55;
      b.addBox(bw, bh, bd, boulderCols[i % boulderCols.length] ?? 0x7b8083, {
        x: sx,
        y: 0.45 + (i % 2) * 0.22,
        z: sz,
        rx: ((i % 3) - 1) * 0.22,
        ry: ry + ((i * 1.3) % 1.4),
        rz: ((i % 2) - 0.5) * 0.28,
        shadeBottom: 0.18,
      });
    }
  }

  private buildLighthouseOptics(): void {
    const lx = 31;
    const lz = 40;
    const lanternY = 14.85;

    const lanternGeom = new THREE.CylinderGeometry(1.02, 1.02, 1.35, 12);
    this.disposableGeometries.push(lanternGeom);
    const lanternMesh = new THREE.Mesh(lanternGeom, this.lighthouseLanternMat);
    lanternMesh.position.set(lx, lanternY, lz);
    lanternMesh.name = 'lighthouse_lantern';
    this.group.add(lanternMesh);

    // Smooth 32-segment open-ended volumetric light beam cone (no end cap, feathered via ShaderMaterial)
    const beamLen = 36;
    const beamGeom = new THREE.ConeGeometry(5.6, beamLen, 32, 1, true);
    // Shift cone apex (uv.y = 1.0) to origin and orient beam outward along +Z
    beamGeom.translate(0, -beamLen * 0.5, 0);
    beamGeom.rotateX(Math.PI * 0.5);
    this.disposableGeometries.push(beamGeom);

    const beamMesh = new THREE.Mesh(beamGeom, this.lighthouseBeamMat);
    beamMesh.position.set(0, 0, 0.9);
    beamMesh.frustumCulled = false;

    this.lighthouseBeamPivot.position.set(lx, lanternY, lz);
    this.lighthouseBeamPivot.add(beamMesh);
    this.group.add(this.lighthouseBeamPivot);
  }

  private buildInstancedPines(): void {
    // Build a single stylized Nordic coastal pine prototype (trunk + 3 layered conical crowns)
    const pine = new GeometryBatcher();
    pine.addCylinder(0.2, 0.3, 1.6, 6, 0x6b4f3a, { y: 0.8, shadeBottom: 0.15 });
    pine.addCone(1.55, 2.7, 7, 0x355e44, { y: 2.55, shadeBottom: 0.16 });
    pine.addCone(1.25, 2.4, 7, 0x3f6e4f, { y: 4.05, shadeBottom: 0.14 });
    pine.addCone(0.85, 2.0, 7, 0x4b7d5b, { y: 5.35, shadeBottom: 0.12 });

    const pineGeom = pine.build();
    this.disposableGeometries.push(pineGeom);

    const rand = mulberry32(20260417);
    const placements: Array<{ x: number; y: number; z: number; scale: number; ry: number }> = [];

    // Place 52 stylized coastal pines on hillside behind road & flanking headlands
    for (let i = 0; i < 52; i++) {
      let x = 0;
      let z = 0;
      let y = 2.0;

      if (i < 34) {
        // Hillside amphitheater behind coastal road (Z = -37..-76)
        x = (rand() - 0.5) * 165;
        z = -37.5 - rand() * 38;
        // Approximate hillside elevation smoothly
        const hillLift = Math.max(0, (-z - 36) * 0.22);
        y = 2.0 + hillLift;
      } else if (i < 43) {
        // West coastal headland
        x = -52 - rand() * 52;
        z = -20 + rand() * 24;
        y = 2.1 + (rand() * 0.8);
      } else {
        // East coastal headland
        x = 52 + rand() * 52;
        z = -20 + rand() * 24;
        y = 2.1 + (rand() * 0.8);
      }

      // Guarantee clear of coastal road, golden sandy beach cove, and St. Nikolai church
      if (z > -33 && z < -23) continue;
      if (x < -48 && x > -86 && z > -9 && z < 12) continue;
      if (Math.hypot(x + 16, z + 58) < 9.5) continue;

      const scale = 0.72 + rand() * 0.68;
      const ry = rand() * Math.PI * 2;
      placements.push({ x, y, z, scale, ry });
    }

    const inst = new THREE.InstancedMesh(pineGeom, this.terrainMaterial, placements.length);
    inst.name = 'nordhafen_pines';
    inst.castShadow = true;
    inst.receiveShadow = true;

    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const e = new THREE.Euler();

    for (let i = 0; i < placements.length; i++) {
      const item = placements[i];
      if (!item) continue;
      p.set(item.x, item.y, item.z);
      e.set(0, item.ry, 0);
      q.setFromEuler(e);
      s.set(item.scale, item.scale * (0.92 + (i % 5) * 0.05), item.scale);
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  private buildInstancedOaks(): void {
    // Lush rounded coastal deciduous oak / flowering hillside bush archetype (1 draw call!)
    const oak = new GeometryBatcher();
    oak.addCylinder(0.22, 0.34, 2.0, 6, 0x694e38, { y: 0.9, shadeBottom: 0.15 });
    oak.addSphere(1.75, 7, 6, 0x4f7d49, { x: 0, y: 3.1, z: 0, shadeBottom: 0.14 });
    oak.addSphere(1.3, 7, 5, 0x5d8d54, { x: 0.95, y: 2.75, z: 0.55, shadeBottom: 0.12 });
    oak.addSphere(1.2, 7, 5, 0x467241, { x: -0.9, y: 2.8, z: -0.45, shadeBottom: 0.14 });
    oak.addSphere(1.05, 6, 5, 0x6b9c60, { x: 0.1, y: 4.15, z: -0.2, shadeBottom: 0.1 });

    const oakGeom = oak.build();
    this.disposableGeometries.push(oakGeom);

    const rand = mulberry32(884213);
    const spots: Array<{ x: number; y: number; z: number; scale: number; ry: number }> = [];
    for (let i = 0; i < 36; i++) {
      let x = 0;
      let z = 0;
      if (i < 24) {
        x = (rand() - 0.5) * 158;
        z = -38.5 - rand() * 34;
      } else if (i < 30) {
        x = -54 - rand() * 44;
        z = -18 - rand() * 5;
      } else {
        x = 54 + rand() * 46;
        z = -18 + rand() * 20;
      }
      if (z > -33.5 && z < -23.0) continue;
      if (x < -48 && x > -86 && z > -9 && z < 12) continue;
      if (Math.hypot(x + 16, z + 58) < 9.5) continue;
      const hillLift = z < -36 ? Math.max(0, (-z - 36) * 0.18) : 0;
      spots.push({
        x,
        y: 1.9 + hillLift,
        z,
        scale: 0.58 + rand() * 0.65,
        ry: rand() * Math.PI * 2,
      });
    }

    const inst = new THREE.InstancedMesh(oakGeom, this.terrainMaterial, spots.length);
    inst.name = 'nordhafen_coastal_oaks';
    inst.castShadow = true;
    inst.receiveShadow = true;

    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const e = new THREE.Euler();
    for (let i = 0; i < spots.length; i++) {
      const item = spots[i]!;
      p.set(item.x, item.y, item.z);
      e.set(0, item.ry, 0);
      q.setFromEuler(e);
      s.set(item.scale, item.scale * (0.9 + (i % 4) * 0.06), item.scale);
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  private buildInstancedDinghies(): THREE.InstancedMesh {
    // Charming miniature wooden rowboats/dinghies moored in quiet outer quay corners (1 DC!)
    const boat = new GeometryBatcher();
    boat.addBoatHull(1.55, 0.72, 3.8, 0xf2ede4, { y: 0.12 });
    boat.addBoatHull(1.58, 0.14, 3.74, 0x245a82, { y: 0.42 });
    boat.addBox(1.22, 0.1, 0.34, 0x9e7448, { y: 0.4, z: 0.2 });
    boat.addBox(1.12, 0.1, 0.34, 0x9e7448, { y: 0.4, z: -0.95 });
    boat.addCylinder(0.035, 0.04, 2.35, 6, 0xc79c68, { x: -0.46, y: 0.48, z: -0.1, rx: Math.PI * 0.5, ry: 0.1 });
    boat.addCylinder(0.035, 0.04, 2.35, 6, 0xc79c68, { x: 0.46, y: 0.48, z: -0.1, rx: Math.PI * 0.5, ry: -0.1 });

    const geom = boat.build();
    this.disposableGeometries.push(geom);

    const inst = new THREE.InstancedMesh(geom, this.terrainMaterial, 2);
    inst.name = 'moored_dinghies';
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.group.add(inst);
    return inst;
  }

  private buildInstancedClouds(): { mesh: THREE.InstancedMesh; mat: THREE.MeshBasicMaterial } {
    // Airy wispy low-poly coastal cloud prototype (unlit translucent sky-white so never looks like a boulder!)
    const c = new GeometryBatcher();
    c.addSphere(4.6, 8, 6, 0xffffff, { x: 0, y: 0.25, z: 0, sx: 1.65, sy: 0.42, sz: 0.95, shadeBottom: 0 });
    c.addSphere(3.5, 8, 6, 0xffffff, { x: -4.6, y: -0.1, z: 0.4, sx: 1.35, sy: 0.36, sz: 0.88, shadeBottom: 0 });
    c.addSphere(3.7, 8, 6, 0xffffff, { x: 4.8, y: -0.05, z: -0.3, sx: 1.4, sy: 0.38, sz: 0.9, shadeBottom: 0 });
    c.addSphere(2.9, 7, 5, 0xffffff, { x: 1.4, y: 0.85, z: 0.2, sx: 1.2, sy: 0.36, sz: 0.82, shadeBottom: 0 });

    const geom = c.build();
    this.disposableGeometries.push(geom);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xf7fbff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.disposableMaterials.push(mat);

    // High-altitude airy clouds (Y = 44..54m) well above hillside & church spire
    this.cloudStates.push(
      { x: -102, y: 46, z: -92, sx: 1.15, sy: 0.92, sz: 1.0, speed: 1.05, ry: 0.1 },
      { x: -42, y: 51, z: -112, sx: 1.45, sy: 1.0, sz: 1.1, speed: 0.85, ry: -0.08 },
      { x: 26, y: 48, z: -96, sx: 1.25, sy: 0.9, sz: 1.0, speed: 1.12, ry: 0.05 },
      { x: 92, y: 53, z: -108, sx: 1.35, sy: 0.98, sz: 1.05, speed: 0.92, ry: -0.12 },
      { x: -124, y: 45, z: -64, sx: 0.95, sy: 0.85, sz: 0.9, speed: 1.22, ry: 0.15 },
      { x: 118, y: 50, z: -72, sx: 1.1, sy: 0.88, sz: 0.95, speed: 0.98, ry: -0.06 },
      { x: -10, y: 54, z: -132, sx: 1.6, sy: 1.05, sz: 1.15, speed: 0.78, ry: 0.03 },
      { x: 64, y: 44, z: -124, sx: 1.2, sy: 0.9, sz: 1.0, speed: 1.02, ry: -0.1 },
    );

    const mesh = new THREE.InstancedMesh(geom, mat, this.cloudStates.length);
    mesh.name = 'coastal_clouds';
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { mesh, mat };
  }

  private buildInstancedBollards(): void {
    // Cast-iron T-head marine mooring bollard prototype
    const bollard = new GeometryBatcher();
    bollard.addCylinder(0.24, 0.28, 0.14, 8, 0x3b444e, { y: 0.07 });
    bollard.addCylinder(0.15, 0.18, 0.48, 8, 0x2c343d, { y: 0.36 });
    bollard.addCylinder(0.23, 0.19, 0.14, 8, 0x252c35, { y: 0.62 });
    const geom = bollard.build();
    this.disposableGeometries.push(geom);

    const positions: Array<[number, number, number]> = [];
    // Along straight quay wall edge (Z = -0.55)
    for (let x = -43; x <= 43; x += 4.3) {
      positions.push([x, 2.1, -0.55]);
    }
    // Along inner faces of breakwaters
    for (let z = 8; z <= 32; z += 8) {
      positions.push([-44.4, 2.45, z]);
      positions.push([44.4, 2.45, z]);
    }

    const inst = new THREE.InstancedMesh(geom, this.terrainMaterial, positions.length);
    inst.name = 'nordhafen_bollards';
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i];
      if (!pos) continue;
      p.set(pos[0], pos[1], pos[2]);
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  private buildInstancedLamps(): void {
    // Architectural Scandinavian dark-steel promenade lamp post
    const post = new GeometryBatcher();
    post.addCylinder(0.14, 0.18, 0.45, 6, 0x2c3540, { y: 0.22 });
    post.addCylinder(0.06, 0.09, 3.6, 6, 0x343f4b, { y: 2.15 });
    post.addBox(0.12, 0.08, 0.65, 0x343f4b, { x: 0, y: 3.92, z: 0.25 });
    post.addCylinder(0.24, 0.16, 0.14, 8, 0x252e38, { x: 0, y: 3.88, z: 0.52 });
    const postGeom = post.build();
    this.disposableGeometries.push(postGeom);

    const globeGeom = new THREE.SphereGeometry(0.19, 8, 6);
    this.disposableGeometries.push(globeGeom);

    // 14 architectural streetlamps along boardwalk & coastal road shoulders
    const lampCoords: Array<[number, number, number, number]> = [
      // Boardwalk lamps facing seaward (Z = -4.2)
      [-39, 2.04, -4.1, 0],
      [-23, 2.04, -4.1, 0],
      [-7.5, 2.04, -4.1, 0],
      [7.5, 2.04, -4.1, 0],
      [23, 2.04, -4.1, 0],
      [39, 2.04, -4.1, 0],
      // Coastal road lamps facing road (Z = -24.1 & -32.0)
      [-34, 2.08, -24.1, Math.PI],
      [-21, 2.08, -24.1, Math.PI],
      [0, 2.08, -24.1, Math.PI],
      [22, 2.08, -24.1, Math.PI],
      [36, 2.08, -24.1, Math.PI],
      [-28, 2.08, -32.0, 0],
      [0, 2.08, -32.0, 0],
      [28, 2.08, -32.0, 0],
    ];

    const postInst = new THREE.InstancedMesh(postGeom, this.terrainMaterial, lampCoords.length);
    postInst.name = 'nordhafen_lamp_posts';
    postInst.castShadow = true;

    const globeInst = new THREE.InstancedMesh(globeGeom, this.lampGlobeMaterial, lampCoords.length);
    globeInst.name = 'nordhafen_lamp_globes';

    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const e = new THREE.Euler();

    for (let i = 0; i < lampCoords.length; i++) {
      const entry = lampCoords[i];
      if (!entry) continue;
      const [x, y, z, ry] = entry;
      p.set(x, y, z);
      e.set(0, ry, 0);
      q.setFromEuler(e);
      m.compose(p, q, s);
      postInst.setMatrixAt(i, m);

      const gx = x + Math.sin(ry) * 0.52;
      const gz = z + Math.cos(ry) * 0.52;
      p.set(gx, y + 3.68, gz);
      m.compose(p, q, s);
      globeInst.setMatrixAt(i, m);
    }

    postInst.instanceMatrix.needsUpdate = true;
    globeInst.instanceMatrix.needsUpdate = true;
    this.group.add(postInst, globeInst);
  }

  private buildInstancedHarborProps(): void {
    // Stylized wooden harbor dockside crate cluster / bench accent
    const prop = new GeometryBatcher();
    prop.addBox(1.15, 0.72, 0.85, 0xa8825a, { x: 0, y: 0.36, z: 0, shadeBottom: 0.14 });
    prop.addBox(0.68, 0.52, 0.62, 0x8e6b46, { x: 0.58, y: 0.26, z: 0.35, ry: 0.3, shadeBottom: 0.14 });
    prop.addCylinder(0.22, 0.22, 0.64, 8, 0x2c668a, { x: -0.58, y: 0.32, z: 0.32, shadeBottom: 0.12 });
    const geom = prop.build();
    this.disposableGeometries.push(geom);

    // Strictly audited >= 4.0m clear of EVERY lamppost, flower planter, bench & build slot!
    const spots: Array<[number, number, number, number]> = [
      [-41.4, 2.04, -10.2, 0.25],
      [-41.2, 2.04, -17.5, -0.4],
      [41.4, 2.04, -10.2, -0.2],
      [41.2, 2.04, -17.5, 0.75],
      [-27.0, 2.08, -3.1, 0.12],
      [27.0, 2.08, -3.1, -0.15],
    ];

    const inst = new THREE.InstancedMesh(geom, this.terrainMaterial, spots.length);
    inst.name = 'nordhafen_harbor_props';
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const e = new THREE.Euler();

    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      if (!spot) continue;
      p.set(spot[0], spot[1], spot[2]);
      e.set(0, spot[3], 0);
      q.setFromEuler(e);
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  private buildSlotPads(): {
    frameMesh: THREE.InstancedMesh;
    fillMesh: THREE.InstancedMesh;
    frameMat: THREE.MeshBasicMaterial;
    fillMat: THREE.MeshBasicMaterial;
  } {
    // Clean hollow architectural border frame (unit 1x1 footprint scaled per slot)
    const frameBatch = new GeometryBatcher();
    const t = 0.045;
    const h = 0.08;
    frameBatch.addBox(1.0, h, t, 0xffffff, { z: 0.5 - t * 0.5, shadeBottom: 0 });
    frameBatch.addBox(1.0, h, t, 0xffffff, { z: -0.5 + t * 0.5, shadeBottom: 0 });
    frameBatch.addBox(t, h, 1.0 - t * 2, 0xffffff, { x: 0.5 - t * 0.5, shadeBottom: 0 });
    frameBatch.addBox(t, h, 1.0 - t * 2, 0xffffff, { x: -0.5 + t * 0.5, shadeBottom: 0 });
    const frameGeom = frameBatch.build();
    this.disposableGeometries.push(frameGeom);

    const fillGeom = new THREE.PlaneGeometry(0.92, 0.92);
    fillGeom.rotateX(-Math.PI * 0.5);
    this.disposableGeometries.push(fillGeom);

    const frameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    this.disposableMaterials.push(frameMat, fillMat);

    const count = NORDHAFEN_STAGE1_SLOTS.length;
    const frameMesh = new THREE.InstancedMesh(frameGeom, frameMat, count);
    frameMesh.name = 'nordhafen_slot_frames';
    frameMesh.renderOrder = 2;

    const fillMesh = new THREE.InstancedMesh(fillGeom, fillMat, count);
    fillMesh.name = 'nordhafen_slot_fills';
    fillMesh.renderOrder = 1;

    // Invisible lightweight picking boxes for zero-draw-call exact slot tap/hover raycasting
    const pickMat = new THREE.MeshBasicMaterial({ visible: false });
    this.disposableMaterials.push(pickMat);

    for (let i = 0; i < count; i++) {
      const slot = NORDHAFEN_STAGE1_SLOTS[i];
      if (!slot) continue;

      const pickGeom = new THREE.BoxGeometry(slot.footprint[0], 1.2, slot.footprint[1]);
      this.disposableGeometries.push(pickGeom);
      const pickMesh = new THREE.Mesh(pickGeom, pickMat);
      const baseY = slot.position[1] + (slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN' ? 0.35 : 0.45);
      pickMesh.position.set(slot.position[0], baseY, slot.position[2]);
      pickMesh.rotation.y = slot.rotationY;
      pickMesh.userData = { pickKind: 'slot', pickId: slot.id };
      this.group.add(pickMesh);
      this.slotPickMeshes.push(pickMesh);
    }

    this.group.add(frameMesh, fillMesh);
    return { frameMesh, fillMesh, frameMat, fillMat };
  }

  /**
   * Updates empty slot pad visuals: subtle architectural outlines at rest,
   * glowing Emerald on valid placement slots, and rich Gold on synergy-boosted slots.
   */
  public updateSlotPads(
    buildingsBySlot: Map<string, BuildingInstance>,
    placementDefId: string | null,
    hoveredSlotId: string | null,
    selectedSlotId: string | null,
    elapsedSec: number,
  ): void {
    const placementDef = placementDefId ? STAGE1_BUILDINGS[placementDefId] ?? null : null;
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.2);

    this.slotFrameMat.opacity = placementDef ? 0.78 + pulse * 0.2 : 0.3;
    this.slotFillMat.opacity = placementDef ? 0.18 + pulse * 0.14 : 0.04;

    for (let i = 0; i < NORDHAFEN_STAGE1_SLOTS.length; i++) {
      const slot: HarborSlotDef | undefined = NORDHAFEN_STAGE1_SLOTS[i];
      if (!slot) continue;

      const occupied = buildingsBySlot.has(slot.id);
      const isHovered = hoveredSlotId === slot.id;
      const isSelected = selectedSlotId === slot.id;
      // Hide empty CORRIDOR road outline when not in Build mode so asphalt road stays crisp
      if (occupied || (!placementDef && !isHovered && !isSelected && slot.zone === 'CORRIDOR')) {
        _slotScale.set(0, 0, 0);
        _slotMat.compose(_slotPos.set(0, -100, 0), _slotQuat.identity(), _slotScale);
        this.slotFrameMesh.setMatrixAt(i, _slotMat);
        this.slotFillMesh.setMatrixAt(i, _slotMat);
        continue;
      }

      const isWater = slot.zone === 'WATER_BERTH' || slot.zone === 'WATER_BASIN';
      const padY = slot.position[1] + (isWater ? 0.16 : 0.13);
      const scaleBoost = isHovered ? 1.03 : 1.0;

      _slotPos.set(slot.position[0], padY, slot.position[2]);
      _slotQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, slot.rotationY);
      _slotScale.set(slot.footprint[0] * scaleBoost, 1, slot.footprint[1] * scaleBoost);
      _slotMat.compose(_slotPos, _slotQuat, _slotScale);

      if (placementDef) {
        const compatible = placementDef.zone === slot.zone;
        if (!compatible) {
          // Dim incompatible empty slots unobtrusively
          _slotScale.set(slot.footprint[0] * 0.9, 1, slot.footprint[1] * 0.9);
          _slotMat.compose(_slotPos, _slotQuat, _slotScale);
          _slotColor.setHex(0x6e7d8a);
        } else {
          // Check if adjacent to a synergy partner for Gold highlight!
          let hasSynergy = false;
          for (const adjId of slot.adjacentSlots) {
            const adjBld = buildingsBySlot.get(adjId);
            if (!adjBld) continue;
            const adjDef = STAGE1_BUILDINGS[adjBld.defId];
            if (
              placementDef.synergyTargets.includes(adjBld.defId) ||
              (adjDef && adjDef.synergyTargets.includes(placementDef.id))
            ) {
              hasSynergy = true;
              break;
            }
          }
          _slotColor.setHex(hasSynergy ? 0xf2b705 : 0x2fa37c);
        }
      } else if (isSelected || isHovered) {
        _slotColor.setHex(0x38bdf8);
      } else {
        // Subtle architectural idle tint by zone
        _slotColor.setHex(isWater ? 0x9fdbe6 : slot.zone === 'CORRIDOR' ? 0xcbd5df : 0xf2ede4);
      }

      this.slotFrameMesh.setMatrixAt(i, _slotMat);
      this.slotFillMesh.setMatrixAt(i, _slotMat);
      this.slotFrameMesh.setColorAt(i, _slotColor);
      this.slotFillMesh.setColorAt(i, _slotColor);
    }

    this.slotFrameMesh.instanceMatrix.needsUpdate = true;
    this.slotFillMesh.instanceMatrix.needsUpdate = true;
    if (this.slotFrameMesh.instanceColor) this.slotFrameMesh.instanceColor.needsUpdate = true;
    if (this.slotFillMesh.instanceColor) this.slotFillMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Smoothly interpolates the 12-minute diurnal lighting system and updates
   * sun/moon, hemisphere light, fog, sky, ocean uniforms, lamps, and lighthouse beam.
   * Zero per-frame heap allocations.
   */
  public updateDiurnal(dayTimeSec: number, theme: ThemePreference, elapsedSec: number): number {
    // Determine normalized cycle progress t in [0, 1]
    let cycleT: number;
    if (theme === 'daylight') {
      cycleT = 0.22; // Crisp sunlit maritime afternoon
    } else if (theme === 'night') {
      cycleT = 0.80; // Atmospheric illuminated harbor night
    } else {
      cycleT = (((dayTimeSec % 720) + 720) % 720) / 720;
    }

    // Locate surrounding keyframes
    let k0 = DIURNAL_KEYFRAMES[0]!;
    let k1 = DIURNAL_KEYFRAMES[DIURNAL_KEYFRAMES.length - 1]!;
    for (let i = 0; i < DIURNAL_KEYFRAMES.length - 1; i++) {
      const a = DIURNAL_KEYFRAMES[i]!;
      const b = DIURNAL_KEYFRAMES[i + 1]!;
      if (cycleT >= a.t && cycleT <= b.t) {
        k0 = a;
        k1 = b;
        break;
      }
    }
    const span = Math.max(0.0001, k1.t - k0.t);
    const localT = (cycleT - k0.t) / span;
    // Smooth hermite interpolation for silky atmospheric transitions
    const s = localT * localT * (3 - 2 * localT);

    const sunAz = lerpNum(k0.sunAzimuth, k1.sunAzimuth, s);
    const sunEl = lerpNum(k0.sunElevation, k1.sunElevation, s);
    const sunDist = 105;
    _sunPosVec.set(
      Math.sin(sunAz) * Math.cos(sunEl) * sunDist,
      Math.sin(sunEl) * sunDist,
      Math.cos(sunAz) * Math.cos(sunEl) * sunDist,
    );
    this.sunLight.position.copy(_sunPosVec);
    this.sunLight.intensity = lerpNum(k0.sunIntensity, k1.sunIntensity, s);
    this.sunLight.color.copy(_cA.setHex(k0.sunColor)).lerp(_cB.setHex(k1.sunColor), s);

    this.hemiLight.intensity = lerpNum(k0.hemiIntensity, k1.hemiIntensity, s);
    this.hemiLight.color.copy(_cA.setHex(k0.hemiSky)).lerp(_cB.setHex(k1.hemiSky), s);
    this.hemiLight.groundColor.copy(_cA.setHex(k0.hemiGround)).lerp(_cB.setHex(k1.hemiGround), s);

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(_cA.setHex(k0.bgColor)).lerp(_cB.setHex(k1.bgColor), s);
    }
    this.fog.color.copy(_cA.setHex(k0.fogColor)).lerp(_cB.setHex(k1.fogColor), s);

    const night = lerpNum(k0.nightFactor, k1.nightFactor, s);
    this.currentNightFactor = night;

    // Sync OceanShader uniforms with diurnal sky & sun
    const u = this.ocean.uniforms;
    u.uSunDir.value.copy(_sunPosVec).normalize();
    u.uSunColor.value.copy(this.sunLight.color);
    u.uFogColor.value.copy(this.fog.color);
    u.uWaterShallow.value.copy(_cA.setHex(k0.waterShallow)).lerp(_cB.setHex(k1.waterShallow), s);
    u.uWaterMid.value.copy(_cA.setHex(k0.waterMid)).lerp(_cB.setHex(k1.waterMid), s);
    u.uWaterDeep.value.copy(_cA.setHex(k0.waterDeep)).lerp(_cB.setHex(k1.waterDeep), s);
    u.uSkyColor.value.copy(_cA.setHex(k0.skyReflect)).lerp(_cB.setHex(k1.skyReflect), s);
    u.uNightFactor.value = night;

    // Smooth dusk/night illumination for village windows, dockside lamps & coastal lighthouse
    this.villageGlowMaterial.emissiveIntensity = 0.05 + night * 1.65;
    this.lampGlobeMaterial.emissiveIntensity = 0.08 + night * 1.95;
    this.lighthouseLanternMat.emissiveIntensity = 0.25 + night * 2.2;
    const beamOpacity = Math.max(0, (night - 0.16) / 0.84) * 0.42;
    this.lighthouseBeamOpacityUniform.value = beamOpacity;
    this.lighthouseBeamPivot.visible = beamOpacity > 0.01;
    this.lighthouseBeamPivot.rotation.y = elapsedSec * 0.58;

    // Smoothly rotate distant hilltop wind turbine rotors
    for (let i = 0; i < this.windTurbineRotors.length; i++) {
      this.windTurbineRotors[i]!.rotation.z = -(elapsedSec * (0.72 + i * 0.08) + i * 1.1);
    }

    // Gently bob 2 moored wooden dinghies in quiet West/East quay pockets (zero GC!)
    for (let i = 0; i < DINGHY_SPECS.length; i++) {
      const [dx, dz, baseYaw] = DINGHY_SPECS[i]!;
      const bobY = 0.08 + Math.sin(elapsedSec * 1.85 + i * 2.1) * 0.07;
      const roll = Math.sin(elapsedSec * 1.55 + i * 1.7) * 0.055;
      const pitch = Math.cos(elapsedSec * 1.9 + i * 1.3) * 0.035;
      const yaw = baseYaw + Math.sin(elapsedSec * 0.45 + i * 1.9) * 0.08;
      this._envPos.set(dx, bobY, dz);
      this._envEuler.set(pitch, yaw, roll, 'YXZ');
      this._envQuat.setFromEuler(this._envEuler);
      this._envScale.set(1, 1, 1);
      this._envMat4.compose(this._envPos, this._envQuat, this._envScale);
      this.dinghyMesh.setMatrixAt(i, this._envMat4);
    }
    this.dinghyMesh.instanceMatrix.needsUpdate = true;

    // Drift 8 airy translucent coastal clouds slowly across high sky & tint smoothly across sunset/night
    const sunsetWeight = Math.max(0, 1.0 - Math.abs(cycleT - 0.5) / 0.14);
    _cA.setHex(0xf7fbff).lerp(_cB.setHex(0xffd2b3), sunsetWeight * 0.68);
    _cA.lerp(_cB.setHex(0x283e5e), night * 0.82);
    this.cloudMat.color.copy(_cA);
    this.cloudMat.opacity = 0.72 - night * 0.34;

    for (let i = 0; i < this.cloudStates.length; i++) {
      const cl = this.cloudStates[i]!;
      const wrappedX = ((((cl.x + elapsedSec * cl.speed + 155) % 310) + 310) % 310) - 155;
      this._envPos.set(wrappedX, cl.y, cl.z);
      this._envEuler.set(0, cl.ry, 0);
      this._envQuat.setFromEuler(this._envEuler);
      this._envScale.set(cl.sx, cl.sy, cl.sz);
      this._envMat4.compose(this._envPos, this._envQuat, this._envScale);
      this.cloudMesh.setMatrixAt(i, this._envMat4);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;

    return night;
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.hemiLight);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    for (const g of this.disposableGeometries) {
      g.dispose();
    }
    for (const m of this.disposableMaterials) {
      m.dispose();
    }
    this.disposableGeometries.length = 0;
    this.disposableMaterials.length = 0;
  }
}
