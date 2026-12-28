import * as THREE from 'three';

const _tempColor = new THREE.Color();
const _tempMatrix = new THREE.Matrix4();
const _tempNormalMatrix = new THREE.Matrix3();
const _tempQuat = new THREE.Quaternion();
const _tempPos = new THREE.Vector3();
const _tempScale = new THREE.Vector3();
const _tempEuler = new THREE.Euler();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

export interface PartTransform {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  /** Subtle vertical darkening toward base (0 = none, 0.15 = soft architectural AO) */
  shadeBottom?: number;
}

/**
 * Merges stylized low-poly architectural primitives into a single vertex-colored
 * non-indexed BufferGeometry so complex buildings & terrain render in 1 draw call.
 */
export class GeometryBatcher {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];

  public addGeometry(
    source: THREE.BufferGeometry,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = source.index ? source.toNonIndexed() : source;
    if (!geom.getAttribute('normal')) {
      geom.computeVertexNormals();
    }

    const posAttr = geom.getAttribute('position');
    const normAttr = geom.getAttribute('normal');
    if (!posAttr || !normAttr) {
      if (geom !== source) geom.dispose();
      return this;
    }

    _tempPos.set(transform.x ?? 0, transform.y ?? 0, transform.z ?? 0);
    _tempEuler.set(transform.rx ?? 0, transform.ry ?? 0, transform.rz ?? 0, 'YXZ');
    _tempQuat.setFromEuler(_tempEuler);
    _tempScale.set(transform.sx ?? 1, transform.sy ?? 1, transform.sz ?? 1);
    _tempMatrix.compose(_tempPos, _tempQuat, _tempScale);
    _tempNormalMatrix.getNormalMatrix(_tempMatrix);

    _tempColor.setHex(colorHex);
    const baseR = _tempColor.r;
    const baseG = _tempColor.g;
    const baseB = _tempColor.b;
    const shadeBottom = transform.shadeBottom ?? 0.08;

    // Compute local Y bounds for subtle grounding AO
    let minY = Infinity;
    let maxY = -Infinity;
    if (shadeBottom > 0) {
      for (let i = 0; i < posAttr.count; i++) {
        const py = posAttr.getY(i);
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    const spanY = Math.max(0.0001, maxY - minY);

    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const ly = posAttr.getY(i);
      const lz = posAttr.getZ(i);

      _v.set(lx, ly, lz).applyMatrix4(_tempMatrix);
      this.positions.push(_v.x, _v.y, _v.z);

      _n.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))
        .applyMatrix3(_tempNormalMatrix)
        .normalize();
      this.normals.push(_n.x, _n.y, _n.z);

      let factor = 1.0;
      if (shadeBottom > 0) {
        const t = (ly - minY) / spanY;
        factor = 1.0 - shadeBottom * (1.0 - t);
      }
      // Subtle top-face warmth & underside coolness for architectural readability
      if (_n.y > 0.7) {
        factor *= 1.04;
      } else if (_n.y < -0.5) {
        factor *= 0.85;
      }
      this.colors.push(baseR * factor, baseG * factor, baseB * factor);
    }

    if (geom !== source) {
      geom.dispose();
    }
    return this;
  }

  public addBox(
    w: number,
    h: number,
    d: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = new THREE.BoxGeometry(w, h, d);
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  public addCylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    radialSegments: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments);
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  public addCone(
    radius: number,
    height: number,
    radialSegments: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = new THREE.ConeGeometry(radius, height, radialSegments);
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  public addSphere(
    radius: number,
    widthSegments: number,
    heightSegments: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  /**
   * Adds a pitched gable prism roof (ridge runs along X by default, width=w, ridge height=h, depth=d).
   */
  public addGableRoof(
    w: number,
    h: number,
    d: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const hw = w * 0.5;
    const hd = d * 0.5;
    // 6 vertices of triangular prism centered at y=0 base, peak at y=h
    const verts = new Float32Array([
      // Front slope (+Z)
      -hw, 0, hd,   hw, 0, hd,   hw, h, 0,
      -hw, 0, hd,   hw, h, 0,   -hw, h, 0,
      // Back slope (-Z)
       hw, 0, -hd, -hw, 0, -hd, -hw, h, 0,
       hw, 0, -hd, -hw, h, 0,    hw, h, 0,
      // Left gable (-X)
      -hw, 0, -hd, -hw, 0, hd,  -hw, h, 0,
      // Right gable (+X)
       hw, 0, hd,   hw, 0, -hd,  hw, h, 0,
      // Underside base
      -hw, 0, -hd,  hw, 0, -hd,  hw, 0, hd,
      -hw, 0, -hd,  hw, 0, hd,  -hw, 0, hd,
    ]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.computeVertexNormals();
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  public addTorus(
    radius: number,
    tube: number,
    radialSegments: number,
    tubularSegments: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const geom = new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments);
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  /**
   * Adds a tapered watertight boat hull prism oriented along Z (bow at +Z, stern at -Z).
   * Every triangle is verified via dot(cross(B-A, C-A), outwardHint) > 0 so WebGL
   * backface culling never leaves the deck or hull sides see-through from any angle.
   */
  public addBoatHull(
    width: number,
    height: number,
    length: number,
    colorHex: number,
    transform: PartTransform = {},
  ): this {
    const hw = width * 0.5;
    const hl = length * 0.5;
    const bowZ = hl;
    const shoulderZ = hl * 0.32;
    const sternZ = -hl;
    const keelHw = hw * 0.62;
    const sternHw = hw * 0.82;
    const sternKeelHw = hw * 0.52;
    const yTop = height * 0.5;
    const yBot = -height * 0.5;

    const p: number[] = [];
    // Guarantees outward-facing CCW winding: dot(cross(B - A, C - A), outwardHint) > 0
    const triOut = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      hx: number, hy: number, hz: number,
    ) => {
      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      if (nx * hx + ny * hy + nz * hz >= 0) {
        p.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      } else {
        p.push(ax, ay, az, cx, cy, cz, bx, by, bz);
      }
    };

    const quadOut = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
      hx: number, hy: number, hz: number,
    ) => {
      triOut(ax, ay, az, bx, by, bz, cx, cy, cz, hx, hy, hz);
      triOut(ax, ay, az, cx, cy, cz, dx, dy, dz, hx, hy, hz);
    };

    // Deck top (+Y outward normal)
    triOut(0, yTop, bowZ, hw, yTop, shoulderZ, -hw, yTop, shoulderZ, 0, 1, 0);
    quadOut(
      -hw, yTop, shoulderZ,
      hw, yTop, shoulderZ,
      sternHw, yTop, sternZ,
      -sternHw, yTop, sternZ,
      0, 1, 0,
    );

    // Starboard bow (+X, +Z outward) & starboard side (+X outward)
    quadOut(
      0, yTop, bowZ,
      0, yBot, bowZ * 0.85,
      keelHw, yBot, shoulderZ,
      hw, yTop, shoulderZ,
      1, 0, 0.35,
    );
    quadOut(
      hw, yTop, shoulderZ,
      keelHw, yBot, shoulderZ,
      sternKeelHw, yBot, sternZ,
      sternHw, yTop, sternZ,
      1, 0, 0,
    );

    // Port bow (-X, +Z outward) & port side (-X outward)
    quadOut(
      -hw, yTop, shoulderZ,
      -keelHw, yBot, shoulderZ,
      0, yBot, bowZ * 0.85,
      0, yTop, bowZ,
      -1, 0, 0.35,
    );
    quadOut(
      -sternHw, yTop, sternZ,
      -sternKeelHw, yBot, sternZ,
      -keelHw, yBot, shoulderZ,
      -hw, yTop, shoulderZ,
      -1, 0, 0,
    );

    // Transom stern (-Z outward)
    quadOut(
      sternHw, yTop, sternZ,
      sternKeelHw, yBot, sternZ,
      -sternKeelHw, yBot, sternZ,
      -sternHw, yTop, sternZ,
      0, 0, -1,
    );

    // Bottom keel (-Y outward)
    triOut(0, yBot, bowZ * 0.85, -keelHw, yBot, shoulderZ, keelHw, yBot, shoulderZ, 0, -1, 0);
    quadOut(
      keelHw, yBot, shoulderZ,
      -keelHw, yBot, shoulderZ,
      -sternKeelHw, yBot, sternZ,
      sternKeelHw, yBot, sternZ,
      0, -1, 0,
    );

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geom.computeVertexNormals();
    this.addGeometry(geom, colorHex, transform);
    geom.dispose();
    return this;
  }

  public isEmpty(): boolean {
    return this.positions.length === 0;
  }

  public build(): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geom.computeBoundingSphere();
    geom.computeBoundingBox();
    return geom;
  }
}

let cachedContactShadowTex: THREE.CanvasTexture | null = null;

/**
 * Generates a lightweight shared 64x64 soft contact shadow texture so buildings
 * and vessels remain crisply grounded even when dynamic shadow maps are disabled.
 */
export function getContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.08,
      size * 0.5,
      size * 0.5,
      size * 0.5,
    );
    grad.addColorStop(0, 'rgba(10, 22, 34, 0.52)');
    grad.addColorStop(0.58, 'rgba(10, 22, 34, 0.24)');
    grad.addColorStop(1, 'rgba(10, 22, 34, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedContactShadowTex = tex;
  return tex;
}

export function disposeSharedBatcherAssets(): void {
  if (cachedContactShadowTex) {
    cachedContactShadowTex.dispose();
    cachedContactShadowTex = null;
  }
}
