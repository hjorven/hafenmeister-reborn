import * as THREE from 'three';

export interface OceanUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uWaterShallow: THREE.IUniform<THREE.Color>;
  uWaterMid: THREE.IUniform<THREE.Color>;
  uWaterDeep: THREE.IUniform<THREE.Color>;
  uSkyColor: THREE.IUniform<THREE.Color>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
  uNightFactor: THREE.IUniform<number>;
  uBathymetryMap: THREE.IUniform<THREE.DataTexture>;
  uMapBounds: THREE.IUniform<THREE.Vector4>; // minX, minZ, invSpanX, invSpanZ
}

export interface OceanSurfaceHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  uniforms: OceanUniforms;
  bathymetryTexture: THREE.DataTexture;
  update: (elapsedSec: number) => void;
  dispose: () => void;
}

function distToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  let t = lenSq > 1e-6 ? (wx * vx + wz * vz) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = px - (ax + t * vx);
  const dz = pz - (az + t * vz);
  return Math.hypot(dx, dz);
}

/**
 * Bakes a 128x128 RGBA DataTexture encoding Nordhafen's shoreline/breakwater SDF
 * (R), bathymetric water depth (G), and cove shelter factor (B).
 */
function createNordhafenBathymetryTexture(): {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4;
} {
  const size = 128;
  const minX = -140;
  const maxX = 140;
  const minZ = -12;
  const maxZ = 168;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  const data = new Uint8Array(size * size * 4);

  for (let iy = 0; iy < size; iy++) {
    const v = (iy + 0.5) / size;
    const z = minZ + v * spanZ;
    for (let ix = 0; ix < size; ix++) {
      const u = (ix + 0.5) / size;
      const x = minX + u * spanX;

      // Distance to straight quay wall (Z = 0, X = -46..+46)
      const dQuay = distToSegment2D(x, z, -46, 0, 46, 0);

      // West breakwater arm: (-46, 0) -> (-46, 40) -> (-34, 48)
      const dWestArm1 = distToSegment2D(x, z, -46, 0, -46, 40) - 2.6;
      const dWestArm2 = distToSegment2D(x, z, -46, 40, -34, 48) - 2.8;

      // East breakwater arm: (46, 0) -> (46, 36) -> (32, 40) + lighthouse roundhead (31, 40)
      const dEastArm1 = distToSegment2D(x, z, 46, 0, 46, 36) - 2.6;
      const dEastArm2 = distToSegment2D(x, z, 46, 36, 32, 40) - 2.8;
      const dLighthouse = Math.hypot(x - 31, z - 40) - 4.4;

      // Flanking coastal rocky headlands outside X = ±46 curving seaward slightly
      const headlandCoastZ =
        Math.abs(x) > 46
          ? Math.min(18, (Math.abs(x) - 46) * 0.24 + Math.sin(x * 0.08) * 2.5)
          : 0;
      const dHeadland = Math.abs(x) > 46 ? z - headlandCoastZ : dQuay;

      let dShore = Math.min(dQuay, dWestArm1, dWestArm2, dEastArm1, dEastArm2, dLighthouse, dHeadland);
      if (z < 0) dShore = 0;
      const shoreNorm = Math.max(0, Math.min(1, dShore / 14.0));

      // Bathymetric depth: shallow turquoise near quay/headlands/breakwaters, deepening smoothly seaward
      const rawDepth = Math.min(
        1,
        Math.max(0, (z - 1.5) / 56.0) * 0.65 + Math.min(1, dShore / 26.0) * 0.45,
      );
      // Dredged central shipping channel along X = -18..+18 stays slightly deeper
      const channelBoost = Math.exp(-((x * x) / (26 * 26))) * Math.max(0, Math.min(1, z / 32)) * 0.16;
      const depthNorm = Math.max(0, Math.min(1, rawDepth + channelBoost));

      // Sheltered inner cove vs open sea (Z > 48)
      const insideX = Math.max(0, 1 - Math.abs(x) / 48);
      const insideZ = Math.max(0, 1 - Math.max(0, z - 8) / 46);
      const shelter = Math.max(0, Math.min(1, insideX * insideZ));

      const idx = (iy * size + ix) * 4;
      data[idx] = Math.round(shoreNorm * 255);
      data[idx + 1] = Math.round(depthNorm * 255);
      data[idx + 2] = Math.round(shelter * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(minX, minZ, 1 / spanX, 1 / spanZ),
  };
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);

    // Clamp vertical displacement strictly to 0.0 at/behind quay wall (Z <= 2.5)
    // and over breakwater/headland footprints so ocean NEVER pokes through land or piers!
    float quayClear = smoothstep(2.5, 16.0, worldPosition.z);
    float sideBreakwaterMask = smoothstep(38.0, 52.0, worldPosition.z)
      + (1.0 - smoothstep(38.0, 44.0, abs(worldPosition.x)));
    float armClear = clamp(sideBreakwaterMask, 0.0, 1.0);
    float eastTipClear = smoothstep(6.0, 13.0, length(worldPosition.xz - vec2(31.0, 40.0)));
    float westTipClear = smoothstep(6.0, 13.0, length(worldPosition.xz - vec2(-34.0, 48.0)));
    float headlandClear = smoothstep(16.0, 28.0, worldPosition.z)
      + (1.0 - smoothstep(42.0, 48.0, abs(worldPosition.x)));
    float waveMask = quayClear * armClear * eastTipClear * westTipClear * clamp(headlandClear, 0.0, 1.0);

    float swellA = sin(worldPosition.x * 0.105 + worldPosition.z * 0.085 + uTime * 1.12);
    float swellB = cos(worldPosition.x * 0.072 - worldPosition.z * 0.128 + uTime * 0.84);
    worldPosition.y += (swellA * 0.10 + swellB * 0.065) * waveMask;

    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uWaterShallow;
  uniform vec3 uWaterMid;
  uniform vec3 uWaterDeep;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uNightFactor;
  uniform sampler2D uBathymetryMap;
  uniform vec4 uMapBounds;

  varying vec3 vWorldPos;

  void main() {
    vec2 mapUv = (vWorldPos.xz - uMapBounds.xy) * uMapBounds.zw;
    vec2 clampedUv = clamp(mapUv, vec2(0.0), vec2(1.0));
    vec3 bathy = texture2D(uBathymetryMap, clampedUv).rgb;

    float shoreDist = bathy.r; // 0 = shoreline, 1 = >= 14m away
    float depth = bathy.g;     // 0 = shallow shoals, 1 = deep basin
    float shelter = bathy.b;   // 1 = sheltered inner cove

    // Outside baked region, treat as open deep sea
    float outsideMap = step(1.0, max(abs(mapUv.x - 0.5) * 2.0, abs(mapUv.y - 0.5) * 2.0));
    shoreDist = mix(shoreDist, 1.0, outsideMap);
    depth = mix(depth, 1.0, outsideMap);
    shelter = mix(shelter, 0.0, outsideMap);

    // Gentle low-frequency 2D domain warp breaks up diagonal highlight bands from high altitude
    vec2 warp = vec2(
      sin(vWorldPos.z * 0.048 + vWorldPos.x * 0.023 + uTime * 0.24) * 3.8
        + cos(vWorldPos.x * 0.037 - vWorldPos.z * 0.052 - uTime * 0.18) * 2.6,
      cos(vWorldPos.x * 0.044 + vWorldPos.z * 0.029 - uTime * 0.21) * 3.8
        + sin(vWorldPos.z * 0.039 - vWorldPos.x * 0.047 + uTime * 0.16) * 2.6
    );
    vec2 wp = vWorldPos.xz + warp;

    // 4 organically domain-warped crossed analytic wave normals (zero parallel banding, zero FBM!)
    float waveAmp = mix(0.052, 0.028, shelter);
    float p1 = wp.x * 0.29 + wp.y * 0.17 + uTime * 1.28;
    float p2 = -wp.x * 0.19 + wp.y * 0.34 + uTime * 1.02;
    float p3 = wp.x * 0.49 - wp.y * 0.41 - uTime * 1.56;
    float p4 = -wp.x * 0.63 - wp.y * 0.55 + uTime * 1.88;

    float dx = (cos(p1) * 0.29 - cos(p2) * 0.19 + cos(p3) * 0.18 - cos(p4) * 0.12) * waveAmp;
    float dz = (cos(p1) * 0.17 + cos(p2) * 0.34 - cos(p3) * 0.15 - cos(p4) * 0.11) * waveAmp;
    vec3 N = normalize(vec3(-dx, 1.0, -dz));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Rich emerald-turquoise to deep sapphire bathymetry ramp
    vec3 baseWater = mix(uWaterShallow, uWaterMid, smoothstep(0.06, 0.50, depth));
    baseWater = mix(baseWater, uWaterDeep, smoothstep(0.42, 0.94, depth));

    // Subtle sunlit shallow caustics & crossed ripple shimmer in protected shoals
    float causticA = sin(p1 * 1.35 + p2 * 0.85) * 0.5 + 0.5;
    float causticB = sin(p3 * 1.1 - p4 * 0.75) * 0.5 + 0.5;
    float caustics = causticA * causticB;
    baseWater += uWaterShallow * caustics * (1.0 - depth) * 0.14 * (1.0 - uNightFactor * 0.72);

    // Maritime-tinted Schlick Fresnel sky reflection (prevents pale afternoon/sunset washout)
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.42 * pow(1.0 - NdotV, 3.6);
    float skyBlend = min(0.18, fresnel * mix(0.36, 0.24, uNightFactor));
    vec3 maritimeSky = mix(uSkyColor, uWaterMid, 0.52);
    vec3 col = mix(baseWater, maritimeSky, skyBlend);

    // Crisp glittering sun/moon specular ripples
    vec3 H = normalize(L + V);
    float specPow = mix(132.0, 74.0, uNightFactor);
    float spec = pow(max(dot(N, H), 0.0), specPow);
    col += uSunColor * spec * mix(0.40, 0.30, uNightFactor);

    // Soft, organically broken lapping harbor wavelets along quay wall & breakwaters
    float breakupA = sin(vWorldPos.x * 0.46 + vWorldPos.z * 0.31 + uTime * 0.95);
    float breakupB = cos(vWorldPos.x * 0.79 - vWorldPos.z * 0.64 - uTime * 1.25);
    float organicBreakup = clamp(0.55 + 0.28 * breakupA + 0.22 * breakupB, 0.0, 1.0);
    float lapPhase = sin(shoreDist * 28.0 - uTime * 2.1 + breakupA * 1.9 + breakupB * 0.9);
    float edgeKiss = (1.0 - smoothstep(0.0, 0.09, shoreDist)) * (0.42 + 0.45 * organicBreakup);
    float lappingWavelet = smoothstep(0.35, 0.92, lapPhase)
      * (1.0 - smoothstep(0.05, 0.27, shoreDist))
      * organicBreakup * 0.48;
    float foamMask = clamp(edgeKiss + lappingWavelet, 0.0, 0.76);
    vec3 foamColor = mix(vec3(0.92, 0.97, 0.99), vec3(0.46, 0.60, 0.74), uNightFactor * 0.76);
    col = mix(col, foamColor, foamMask);

    // Sleek elongated wind-driven open-sea wave crest glints (never circular polka-dots!)
    float crestRidge = smoothstep(0.84, 0.99, sin(wp.y * 0.58 + wp.x * 0.08 + uTime * 1.35) * 0.5 + 0.5);
    float crestSpan = smoothstep(0.22, 0.86, sin(wp.x * 0.13 - wp.y * 0.04 - uTime * 0.48 + sin(p3 * 0.4) * 0.6) * 0.5 + 0.5);
    float crest = crestRidge * crestSpan * (1.0 - shelter) * 0.10 * (1.0 - uNightFactor * 0.65);
    col += vec3(0.80, 0.93, 0.99) * crest;

    // Blend water horizon fog toward deep twilight-maritime blue (never peachy/washed-out at golden hour)
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, camDist);
    vec3 maritimeHorizonFog = mix(uFogColor, uWaterDeep, 0.55);
    col = mix(col, maritimeHorizonFog, fogFactor);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createOceanSurface(): OceanSurfaceHandle {
  const { texture, bounds } = createNordhafenBathymetryTexture();

  const uniforms: OceanUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.55).normalize() },
    uWaterShallow: { value: new THREE.Color(0x2496a8) },
    uWaterMid: { value: new THREE.Color(0x156582) },
    uWaterDeep: { value: new THREE.Color(0x0d3d5c) },
    uSkyColor: { value: new THREE.Color(0x8cc3de) },
    uFogColor: { value: new THREE.Color(0xd7e9f2) },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uFogNear: { value: 130 },
    uFogFar: { value: 360 },
    uNightFactor: { value: 0 },
    uBathymetryMap: { value: texture },
    uMapBounds: { value: bounds },
  };

  // Single high-tessellation plane spanning cove + coastal horizon (1 draw call!)
  const geometry = new THREE.PlaneGeometry(520, 420, 88, 72);
  geometry.rotateX(-Math.PI * 0.5);

  const material = new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    uniforms,
    depthWrite: true,
    transparent: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  // Centered seaward so quay land at Z < 0 sits cleanly above water
  mesh.position.set(0, 0, 165);
  mesh.name = 'nordhafen_ocean';
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    uniforms,
    bathymetryTexture: texture,
    update(elapsedSec: number) {
      uniforms.uTime.value = elapsedSec;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
