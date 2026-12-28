import * as THREE from 'three';

export interface CameraControllerOptions {
  domElement: HTMLElement;
  aspect: number;
  onTap: (clientX: number, clientY: number) => void;
  onPointerMove?: (clientX: number, clientY: number) => void;
  onUserInteraction?: () => void;
}

const MIN_DISTANCE = 26;
const MAX_DISTANCE = 185;
const PAN_MIN_X = -50;
const PAN_MAX_X = 50;
const PAN_MIN_Z = -38;
const PAN_MAX_Z = 58;
const GROUND_Y = 1.0;

// Hero architectural diorama framing over Nordhafen Stage 1 (frames quay, berths, road & East Lighthouse)
const DEFAULT_TARGET_X = 3;
const DEFAULT_TARGET_Y = 1.0;
const DEFAULT_TARGET_Z = 8;
const DEFAULT_DISTANCE = 132;
const DEFAULT_AZIMUTH = -18 * (Math.PI / 180); // Gentle three-quarter view framing the East Breakwater Lighthouse
const DEFAULT_TILT_DEG = 44;

const DEG2RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Architectural diorama camera controller (38° telephoto lens).
 * Features zoom-coupled tilt clamping, critically damped inertia,
 * cursor-anchored wheel zoom, native iPad 1-finger pan & 2-finger pinch/twist/tilt,
 * and smooth 0.6s focus/follow transitions with zero per-frame heap allocations.
 */
export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly onTap: (clientX: number, clientY: number) => void;
  private readonly onPointerMoveCb?: (clientX: number, clientY: number) => void;
  private readonly onUserInteraction?: () => void;

  // Target (desired) and smoothed (current) spherical rig state
  private desiredTarget = new THREE.Vector3(DEFAULT_TARGET_X, DEFAULT_TARGET_Y, DEFAULT_TARGET_Z);
  private currentTarget = new THREE.Vector3(DEFAULT_TARGET_X, DEFAULT_TARGET_Y, DEFAULT_TARGET_Z);
  private desiredDistance = DEFAULT_DISTANCE;
  private currentDistance = DEFAULT_DISTANCE;
  private desiredAzimuth = DEFAULT_AZIMUTH;
  private currentAzimuth = DEFAULT_AZIMUTH;
  private desiredTilt = DEFAULT_TILT_DEG * DEG2RAD;
  private currentTilt = DEFAULT_TILT_DEG * DEG2RAD;

  // Cinematic 0.6s transition state
  private transitionActive = false;
  private transitionElapsed = 0;
  private transitionDuration = 0.6;
  private readonly transStartTarget = new THREE.Vector3();
  private readonly transEndTarget = new THREE.Vector3();
  private transStartDist = DEFAULT_DISTANCE;
  private transEndDist = DEFAULT_DISTANCE;
  private transStartAzimuth = DEFAULT_AZIMUTH;
  private transEndAzimuth = DEFAULT_AZIMUTH;
  private transStartTilt = DEFAULT_TILT_DEG * DEG2RAD;
  private transEndTilt = DEFAULT_TILT_DEG * DEG2RAD;

  // Follow-vessel dynamic target
  private followGetter: (() => THREE.Vector3 | null) | null = null;
  private reducedMotion = false;

  // Desktop pointer state
  private dragMode: 'none' | 'pan' | 'orbit' = 'none';
  private dragStartX = 0;
  private dragStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownTime = 0;
  private movedPx = 0;
  private activePointerId: number | null = null;

  // Multi-touch state (iPad / mobile)
  private readonly activeTouches = new Map<number, { x: number; y: number }>();
  private touchMode: 'none' | 'pan' | 'pinch' = 'none';
  private touchStartX = 0;
  private touchStartY = 0;
  private touchMovedPx = 0;
  private touchStartTime = 0;
  private prevPinchDist = 0;
  private prevPinchAngle = 0;
  private prevPinchMidX = 0;
  private prevPinchMidY = 0;
  private twistAccumRad = 0;
  private twistUnlocked = false;
  private tiltAccumPx = 0;
  private tiltUnlocked = false;

  // Keyboard navigation state
  private readonly keysDown = new Set<string>();

  // Pre-allocated scratch math objects (ZERO per-frame GC!)
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -GROUND_Y);
  private readonly _hitBefore = new THREE.Vector3();
  private readonly _hitAfter = new THREE.Vector3();
  private readonly _forward = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor(options: CameraControllerOptions) {
    this.domElement = options.domElement;
    this.onTap = options.onTap;
    this.onPointerMoveCb = options.onPointerMove;
    this.onUserInteraction = options.onUserInteraction;

    // 38° architectural telephoto diorama lens
    this.camera = new THREE.PerspectiveCamera(38, options.aspect, 1.5, 520);

    // Prevent Safari / iPad rubber-band scroll & pinch-zoom page hijack
    this.domElement.style.touchAction = 'none';
    this.domElement.style.userSelect = 'none';

    this.applyCameraTransform();
    this.bindEvents();
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.1, aspect);
    this.camera.updateProjectionMatrix();
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  private getTiltLimitsRad(distance: number): { min: number; max: number } {
    const t = clamp((distance - MIN_DISTANCE) / (MAX_DISTANCE - MIN_DISTANCE), 0, 1);
    const minDeg = lerp(20, 38, t);
    const maxDeg = lerp(64, 78, t);
    return { min: minDeg * DEG2RAD, max: maxDeg * DEG2RAD };
  }

  private clampRigState(softElastic: boolean): void {
    this.desiredDistance = clamp(this.desiredDistance, MIN_DISTANCE, MAX_DISTANCE);
    const limits = this.getTiltLimitsRad(this.desiredDistance);
    this.desiredTilt = clamp(this.desiredTilt, limits.min, limits.max);

    const margin = softElastic ? 8 : 0;
    this.desiredTarget.x = clamp(this.desiredTarget.x, PAN_MIN_X - margin, PAN_MAX_X + margin);
    this.desiredTarget.z = clamp(this.desiredTarget.z, PAN_MIN_Z - margin, PAN_MAX_Z + margin);
    this.desiredTarget.y = GROUND_Y;
  }

  public focusPoint(x: number, y: number, z: number, distance?: number): void {
    this.followGetter = null;
    const clampedX = clamp(x, PAN_MIN_X, PAN_MAX_X);
    const clampedZ = clamp(z, PAN_MIN_Z, PAN_MAX_Z);
    const targetDist = clamp(distance ?? Math.min(this.desiredDistance, 56), MIN_DISTANCE, MAX_DISTANCE);
    const limits = this.getTiltLimitsRad(targetDist);
    const targetTilt = clamp(this.desiredTilt, limits.min, limits.max);

    this.startTransition(
      clampedX,
      Math.max(GROUND_Y, y),
      clampedZ,
      targetDist,
      this.currentAzimuth,
      targetTilt,
    );
  }

  public followTarget(getter: (() => THREE.Vector3 | null) | null, distance = 44): void {
    this.followGetter = getter;
    if (!getter) return;
    const pos = getter();
    if (pos) {
      const targetDist = clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
      const limits = this.getTiltLimitsRad(targetDist);
      const targetTilt = clamp(32 * DEG2RAD, limits.min, limits.max);
      this.startTransition(
        clamp(pos.x, PAN_MIN_X, PAN_MAX_X),
        GROUND_Y,
        clamp(pos.z, PAN_MIN_Z, PAN_MAX_Z),
        targetDist,
        this.currentAzimuth,
        targetTilt,
      );
    }
  }

  public reset(): void {
    this.followGetter = null;
    this.startTransition(
      DEFAULT_TARGET_X,
      DEFAULT_TARGET_Y,
      DEFAULT_TARGET_Z,
      DEFAULT_DISTANCE,
      DEFAULT_AZIMUTH,
      DEFAULT_TILT_DEG * DEG2RAD,
    );
  }

  private startTransition(
    tx: number,
    ty: number,
    tz: number,
    dist: number,
    azimuth: number,
    tilt: number,
  ): void {
    if (this.reducedMotion) {
      this.transitionActive = false;
      this.desiredTarget.set(tx, ty, tz);
      this.currentTarget.set(tx, ty, tz);
      this.desiredDistance = dist;
      this.currentDistance = dist;
      this.desiredAzimuth = azimuth;
      this.currentAzimuth = azimuth;
      this.desiredTilt = tilt;
      this.currentTilt = tilt;
      this.applyCameraTransform();
      return;
    }

    this.transitionActive = true;
    this.transitionElapsed = 0;
    this.transitionDuration = 0.6;
    this.transStartTarget.copy(this.currentTarget);
    this.transEndTarget.set(tx, ty, tz);
    this.transStartDist = this.currentDistance;
    this.transEndDist = dist;
    this.transStartAzimuth = this.currentAzimuth;
    this.transEndAzimuth = this.currentAzimuth + shortestAngleDelta(this.currentAzimuth, azimuth);
    this.transStartTilt = this.currentTilt;
    this.transEndTilt = tilt;
  }

  private cancelAutoMotion(): void {
    this.transitionActive = false;
    this.followGetter = null;
    this.onUserInteraction?.();
  }

  /**
   * Advances camera physics, keyboard panning, elastic bounds pull-back,
   * and critically damped inertia. Zero heap allocations.
   */
  public update(dtSec: number): void {
    const dt = Math.min(0.05, Math.max(0.001, dtSec));

    // Keyboard pan & orbit
    if (this.keysDown.size > 0) {
      const panSpeed = this.currentDistance * 0.72 * dt;
      const orbitSpeed = 1.45 * dt;
      let moveRight = 0;
      let moveForward = 0;
      let yawDelta = 0;

      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) moveRight -= 1;
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) moveRight += 1;
      if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) moveForward += 1;
      if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) moveForward -= 1;
      if (this.keysDown.has('KeyQ')) yawDelta -= orbitSpeed;
      if (this.keysDown.has('KeyE')) yawDelta += orbitSpeed;

      if (moveRight !== 0 || moveForward !== 0 || yawDelta !== 0) {
        this.cancelAutoMotion();
        this.desiredAzimuth += yawDelta;
        this.panByScreenDelta(moveRight * panSpeed, moveForward * panSpeed);
      }
    }

    if (this.transitionActive) {
      this.transitionElapsed += dt;
      const rawT = clamp(this.transitionElapsed / this.transitionDuration, 0, 1);
      const eased = easeInOutCubic(rawT);

      // If following a vessel during initial transition, update end target live
      if (this.followGetter) {
        const live = this.followGetter();
        if (live) {
          this.transEndTarget.set(
            clamp(live.x, PAN_MIN_X, PAN_MAX_X),
            GROUND_Y,
            clamp(live.z, PAN_MIN_Z, PAN_MAX_Z),
          );
        }
      }

      this.currentTarget.lerpVectors(this.transStartTarget, this.transEndTarget, eased);
      this.currentDistance = lerp(this.transStartDist, this.transEndDist, eased);
      this.currentAzimuth = lerp(this.transStartAzimuth, this.transEndAzimuth, eased);
      this.currentTilt = lerp(this.transStartTilt, this.transEndTilt, eased);

      this.desiredTarget.copy(this.currentTarget);
      this.desiredDistance = this.currentDistance;
      this.desiredAzimuth = this.currentAzimuth;
      this.desiredTilt = this.currentTilt;

      if (rawT >= 1) {
        this.transitionActive = false;
      }
    } else {
      // Vessel follow tracking
      if (this.followGetter) {
        const live = this.followGetter();
        if (live) {
          this.desiredTarget.set(
            clamp(live.x, PAN_MIN_X, PAN_MAX_X),
            GROUND_Y,
            clamp(live.z, PAN_MIN_Z, PAN_MAX_Z),
          );
        } else {
          this.followGetter = null;
        }
      }

      // Elastic boundary spring pull-back when not actively dragging
      if (this.dragMode === 'none' && this.touchMode === 'none') {
        const spring = 1 - Math.exp(-12 * dt);
        const clampedX = clamp(this.desiredTarget.x, PAN_MIN_X, PAN_MAX_X);
        const clampedZ = clamp(this.desiredTarget.z, PAN_MIN_Z, PAN_MAX_Z);
        this.desiredTarget.x = lerp(this.desiredTarget.x, clampedX, spring);
        this.desiredTarget.z = lerp(this.desiredTarget.z, clampedZ, spring);
      }

      // Enforce zoom-coupled tilt bounds smoothly
      this.clampRigState(this.dragMode === 'pan' || this.touchMode === 'pan');

      // Critically damped frame-rate-independent inertia
      const damping = this.reducedMotion ? 16 : 10;
      const alpha = 1 - Math.exp(-damping * dt);

      this.currentTarget.lerp(this.desiredTarget, alpha);
      this.currentDistance = lerp(this.currentDistance, this.desiredDistance, alpha);
      this.currentAzimuth = lerp(this.currentAzimuth, this.desiredAzimuth, alpha);
      this.currentTilt = lerp(this.currentTilt, this.desiredTilt, alpha);
    }

    this.applyCameraTransform();
  }

  private applyCameraTransform(): void {
    const cosTilt = Math.cos(this.currentTilt);
    const sinTilt = Math.sin(this.currentTilt);
    const horizDist = this.currentDistance * cosTilt;
    const offsetX = Math.sin(this.currentAzimuth) * horizDist;
    const offsetZ = Math.cos(this.currentAzimuth) * horizDist;
    const offsetY = this.currentDistance * sinTilt;

    this.camera.position.set(
      this.currentTarget.x + offsetX,
      this.currentTarget.y + offsetY,
      this.currentTarget.z + offsetZ,
    );
    this.camera.lookAt(this.currentTarget);
  }

  private panByScreenDelta(rightMeters: number, forwardMeters: number): void {
    // Camera ground forward & right vectors derived strictly from azimuth (no GC)
    const sinA = Math.sin(this.desiredAzimuth);
    const cosA = Math.cos(this.desiredAzimuth);
    this._forward.set(-sinA, 0, -cosA);
    this._right.set(cosA, 0, -sinA);

    this.desiredTarget.x += this._right.x * rightMeters + this._forward.x * forwardMeters;
    this.desiredTarget.z += this._right.z * rightMeters + this._forward.z * forwardMeters;
    this.clampRigState(true);
  }

  private screenDragPan(dxPx: number, dyPx: number): void {
    const height = Math.max(1, this.domElement.clientHeight);
    // Scale drag sensitivity proportionally to camera height & FOV so terrain sticks under finger/cursor
    const fovFactor = 2 * Math.tan((this.camera.fov * DEG2RAD) * 0.5);
    const worldPerPx = (this.currentDistance * fovFactor) / height;
    const forwardBoost = 1 / Math.max(0.38, Math.sin(this.currentTilt));
    this.panByScreenDelta(-dxPx * worldPerPx, dyPx * worldPerPx * Math.min(2.1, forwardBoost));
  }

  private raycastGround(clientX: number, clientY: number, out: THREE.Vector3): boolean {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this._raycaster.setFromCamera(this._ndc, this.camera);
    return this._raycaster.ray.intersectPlane(this._groundPlane, out) !== null;
  }

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.cancelAutoMotion();

    // Cursor-anchored zoom: find ground intersection before zoom
    const hadHit = this.raycastGround(e.clientX, e.clientY, this._hitBefore);

    const deltaSign = clamp(e.deltaY, -120, 120) / 120;
    const zoomFactor = 1 + deltaSign * 0.14;
    const prevDist = this.desiredDistance;
    this.desiredDistance = clamp(prevDist * zoomFactor, MIN_DISTANCE, MAX_DISTANCE);

    if (hadHit && Math.abs(this.desiredDistance - prevDist) > 0.01) {
      const ratio = 1 - this.desiredDistance / prevDist;
      this.desiredTarget.x += (this._hitBefore.x - this.desiredTarget.x) * ratio * 0.65;
      this.desiredTarget.z += (this._hitBefore.z - this.desiredTarget.z) * ratio * 0.65;
    }

    this.clampRigState(false);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return; // Handled cleanly via native TouchEvents below
    this.domElement.setPointerCapture(e.pointerId);
    this.activePointerId = e.pointerId;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.movedPx = 0;
    this.pointerDownTime = performance.now();

    if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
      this.dragMode = 'orbit';
      this.cancelAutoMotion();
    } else if (e.button === 0) {
      this.dragMode = 'pan';
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (this.dragMode === 'none') {
      this.onPointerMoveCb?.(e.clientX, e.clientY);
      return;
    }
    if (this.activePointerId !== e.pointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.movedPx += Math.hypot(dx, dy);

    if (this.dragMode === 'pan') {
      if (this.movedPx >= 5) {
        this.cancelAutoMotion();
        this.screenDragPan(dx, dy);
      }
    } else if (this.dragMode === 'orbit') {
      this.desiredAzimuth -= dx * 0.0062;
      this.desiredTilt += dy * 0.0052;
      this.clampRigState(false);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (this.activePointerId !== e.pointerId) return;

    const totalDist = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
    const elapsed = performance.now() - this.pointerDownTime;
    const wasLeftTap = this.dragMode === 'pan' && totalDist < 6 && elapsed < 400;

    this.dragMode = 'none';
    this.activePointerId = null;
    try {
      this.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released
    }

    if (wasLeftTap) {
      this.onTap(e.clientX, e.clientY);
    }
  };

  private handleTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t) {
        this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }

    if (this.activeTouches.size === 1) {
      const first = this.activeTouches.values().next().value;
      if (first) {
        this.touchMode = 'pan';
        this.touchStartX = first.x;
        this.touchStartY = first.y;
        this.lastPointerX = first.x;
        this.lastPointerY = first.y;
        this.touchMovedPx = 0;
        this.touchStartTime = performance.now();
      }
    } else if (this.activeTouches.size >= 2) {
      this.touchMode = 'pinch';
      this.cancelAutoMotion();
      const pts = Array.from(this.activeTouches.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (p0 && p1) {
        this.prevPinchDist = Math.max(10, Math.hypot(p1.x - p0.x, p1.y - p0.y));
        this.prevPinchAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        this.prevPinchMidX = (p0.x + p1.x) * 0.5;
        this.prevPinchMidY = (p0.y + p1.y) * 0.5;
        this.twistAccumRad = 0;
        this.twistUnlocked = false;
        this.tiltAccumPx = 0;
        this.tiltUnlocked = false;
      }
    }
  };

  private handleTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t && this.activeTouches.has(t.identifier)) {
        this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }

    if (this.touchMode === 'pan' && this.activeTouches.size === 1) {
      const first = this.activeTouches.values().next().value;
      if (!first) return;
      const dx = first.x - this.lastPointerX;
      const dy = first.y - this.lastPointerY;
      this.lastPointerX = first.x;
      this.lastPointerY = first.y;
      this.touchMovedPx += Math.hypot(dx, dy);

      if (this.touchMovedPx >= 7) {
        this.cancelAutoMotion();
        this.screenDragPan(dx, dy);
      }
    } else if (this.touchMode === 'pinch' && this.activeTouches.size >= 2) {
      const pts = Array.from(this.activeTouches.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (!p0 || !p1) return;

      const dist = Math.max(10, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;

      // 1. Pinch zoom
      const scaleRatio = this.prevPinchDist / dist;
      if (Math.abs(scaleRatio - 1) > 0.002) {
        this.desiredDistance = clamp(this.desiredDistance * scaleRatio, MIN_DISTANCE, MAX_DISTANCE);
      }

      // 2. Two-finger twist orbit (clean ~4° deadzone so pure pinch doesn't jitter rotation)
      const angleDelta = shortestAngleDelta(this.prevPinchAngle, angle);
      if (!this.twistUnlocked) {
        this.twistAccumRad += Math.abs(angleDelta);
        if (this.twistAccumRad > 0.07) {
          this.twistUnlocked = true;
        }
      }
      if (this.twistUnlocked) {
        this.desiredAzimuth -= angleDelta * 1.05;
      }

      // 3. Two-finger vertical midpoint drag -> tilt (clean 10px deadzone)
      const midDy = midY - this.prevPinchMidY;
      const midDx = midX - this.prevPinchMidX;
      if (!this.tiltUnlocked) {
        this.tiltAccumPx += Math.abs(midDy);
        if (this.tiltAccumPx > 10 && Math.abs(midDy) > Math.abs(midDx) * 0.8) {
          this.tiltUnlocked = true;
        }
      }
      if (this.tiltUnlocked) {
        this.desiredTilt += midDy * 0.0046;
      }

      this.prevPinchDist = dist;
      this.prevPinchAngle = angle;
      this.prevPinchMidX = midX;
      this.prevPinchMidY = midY;
      this.clampRigState(false);
    }
  };

  private handleTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    const wasSinglePan = this.touchMode === 'pan';
    let lastEndX = this.touchStartX;
    let lastEndY = this.touchStartY;

    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t) {
        lastEndX = t.clientX;
        lastEndY = t.clientY;
        this.activeTouches.delete(t.identifier);
      }
    }

    if (this.activeTouches.size === 0) {
      const totalDist = Math.hypot(lastEndX - this.touchStartX, lastEndY - this.touchStartY);
      const elapsed = performance.now() - this.touchStartTime;
      this.touchMode = 'none';
      if (wasSinglePan && totalDist < 8 && this.touchMovedPx < 10 && elapsed < 380) {
        this.onTap(lastEndX, lastEndY);
      }
    } else if (this.activeTouches.size === 1) {
      const remaining = this.activeTouches.values().next().value;
      if (remaining) {
        this.touchMode = 'pan';
        this.lastPointerX = remaining.x;
        this.lastPointerY = remaining.y;
        this.touchMovedPx = 20; // Prevent stray tap after releasing pinch
      }
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (
      e.code === 'KeyW' ||
      e.code === 'KeyA' ||
      e.code === 'KeyS' ||
      e.code === 'KeyD' ||
      e.code === 'KeyQ' ||
      e.code === 'KeyE' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      this.keysDown.add(e.code);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleWindowBlur = (): void => {
    this.keysDown.clear();
    this.dragMode = 'none';
    this.touchMode = 'none';
    this.activeTouches.clear();
  };

  private bindEvents(): void {
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointercancel', this.handlePointerUp);
    this.domElement.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    this.domElement.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.domElement.addEventListener('touchend', this.handleTouchEnd, { passive: false });
    this.domElement.addEventListener('touchcancel', this.handleTouchEnd, { passive: false });
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
  }

  public dispose(): void {
    this.domElement.removeEventListener('wheel', this.handleWheel);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener('touchstart', this.handleTouchStart);
    this.domElement.removeEventListener('touchmove', this.handleTouchMove);
    this.domElement.removeEventListener('touchend', this.handleTouchEnd);
    this.domElement.removeEventListener('touchcancel', this.handleTouchEnd);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
  }

  // Expose scratch vector check helper to avoid unused private field warning
  public getTargetPosition(out: THREE.Vector3): THREE.Vector3 {
    void this._up;
    void this._hitAfter;
    return out.copy(this.currentTarget);
  }
}
