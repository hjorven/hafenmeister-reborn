import type * as THREE from 'three';
import type { QualityPreset } from '../types/state';
import type { WorldPerfStats } from '../types/world-bridge';

export type EffectiveQualityTier = 'eco' | 'balanced' | 'ultra';

export interface QualityCallbacks {
  onQualityChanged: (tier: EffectiveQualityTier, dpr: number, shadowsEnabled: boolean) => void;
}

function detectMobileOrTablet(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIPadOS =
    /iPad|Macintosh/.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  const isMobileUA = /iPhone|iPod|Android|Mobile/i.test(ua);
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return isIPadOS || isMobileUA || (coarsePointer && window.innerWidth <= 1366);
}

/**
 * Adaptive 60-FPS performance governor.
 * Tracks rolling frame time with zero per-frame heap allocations, preserves crisp
 * native Retina DPR (up to 2.0) on iPad/desktop with shadows disabled on mobile,
 * and only steps DPR down gently (2.0 -> 1.5) under sustained heavy load (>25ms for 3s).
 */
export class QualityGovernor {
  private readonly isMobile: boolean;
  private preset: QualityPreset = 'auto';
  private effectiveTier: EffectiveQualityTier;
  private currentDpr: number;
  private shadowsEnabled: boolean;
  private readonly callbacks: QualityCallbacks;

  private readonly frameSamples = new Float32Array(60);
  private sampleIndex = 0;
  private sampleCount = 0;
  private elapsedSinceAdjustSec = 0;
  private highLoadSeconds = 0;
  private lowLoadSeconds = 0;
  private rollingFps = 60;

  constructor(initialPreset: QualityPreset, callbacks: QualityCallbacks) {
    this.isMobile = detectMobileOrTablet();
    this.callbacks = callbacks;
    this.preset = initialPreset;
    const resolved = this.resolveInitialConfig(initialPreset);
    this.effectiveTier = resolved.tier;
    this.currentDpr = resolved.dpr;
    this.shadowsEnabled = resolved.shadows;
  }

  private getNativeDpr(): number {
    if (typeof window === 'undefined') return 1;
    return Math.max(1, window.devicePixelRatio || 1);
  }

  private resolveInitialConfig(preset: QualityPreset): {
    tier: EffectiveQualityTier;
    dpr: number;
    shadows: boolean;
  } {
    const nativeDpr = this.getNativeDpr();
    if (preset === 'eco') {
      return { tier: 'eco', dpr: 1.0, shadows: false };
    }
    if (preset === 'balanced') {
      return {
        tier: 'balanced',
        dpr: Math.min(nativeDpr, 2.0),
        shadows: false,
      };
    }
    if (preset === 'ultra') {
      return {
        tier: 'ultra',
        dpr: Math.min(nativeDpr, 2.0),
        shadows: true,
      };
    }
    // 'auto': crisp Retina DPR (up to 2.0) on both iPad/mobile and desktop;
    // shadows OFF on mobile/iPad for locked 60 FPS, soft shadows ON for desktop.
    if (this.isMobile) {
      return {
        tier: 'balanced',
        dpr: Math.min(nativeDpr, 2.0),
        shadows: false,
      };
    }
    return {
      tier: 'ultra',
      dpr: Math.min(nativeDpr, 2.0),
      shadows: true,
    };
  }

  public setPreset(preset: QualityPreset): void {
    if (this.preset === preset) return;
    this.preset = preset;
    const next = this.resolveInitialConfig(preset);
    this.effectiveTier = next.tier;
    this.currentDpr = next.dpr;
    this.shadowsEnabled = next.shadows;
    this.highLoadSeconds = 0;
    this.lowLoadSeconds = 0;
    this.elapsedSinceAdjustSec = 0;
    this.callbacks.onQualityChanged(this.effectiveTier, this.currentDpr, this.shadowsEnabled);
  }

  public getDpr(): number {
    return this.currentDpr;
  }

  public getTier(): EffectiveQualityTier {
    return this.effectiveTier;
  }

  public areShadowsEnabled(): boolean {
    return this.shadowsEnabled;
  }

  public getShadowMapSize(): number {
    if (!this.shadowsEnabled) return 1024;
    return this.isMobile ? 1024 : 2048;
  }

  /**
   * Call once per animation frame with frame delta in seconds (dtSec).
   * Performs zero allocations.
   */
  public recordFrame(dtSec: number): void {
    // Ignore tab-background spikes > 120ms
    const clampedMs = Math.min(120, Math.max(2, dtSec * 1000));
    this.frameSamples[this.sampleIndex] = clampedMs;
    this.sampleIndex = (this.sampleIndex + 1) % this.frameSamples.length;
    if (this.sampleCount < this.frameSamples.length) {
      this.sampleCount++;
    }

    let sumMs = 0;
    for (let i = 0; i < this.sampleCount; i++) {
      sumMs += this.frameSamples[i] ?? 16.67;
    }
    const avgMs = sumMs / Math.max(1, this.sampleCount);
    this.rollingFps = Math.min(144, Math.round(1000 / Math.max(4, avgMs)));

    // Only auto-adjust in 'auto' or 'balanced' mode (respect explicit eco/ultra unless severe thermal throttle on mobile)
    this.elapsedSinceAdjustSec += dtSec;
    if (this.sampleCount < 30 || this.elapsedSinceAdjustSec < 1.5) return;

    const allowAdaptive = this.preset === 'auto' || this.preset === 'balanced';
    if (!allowAdaptive) return;

    if (avgMs > 25.0) {
      this.highLoadSeconds += dtSec;
      this.lowLoadSeconds = 0;
      if (this.highLoadSeconds >= 3.0) {
        this.stepDown();
        this.highLoadSeconds = 0;
        this.elapsedSinceAdjustSec = 0;
      }
    } else if (avgMs < 14.5 && this.preset === 'auto') {
      this.lowLoadSeconds += dtSec;
      this.highLoadSeconds = 0;
      if (this.lowLoadSeconds >= 6.0) {
        this.stepUp();
        this.lowLoadSeconds = 0;
        this.elapsedSinceAdjustSec = 0;
      }
    } else {
      this.highLoadSeconds = Math.max(0, this.highLoadSeconds - dtSec * 0.5);
      this.lowLoadSeconds = Math.max(0, this.lowLoadSeconds - dtSec * 0.5);
    }
  }

  private stepDown(): void {
    let changed = false;
    if (this.shadowsEnabled) {
      this.shadowsEnabled = false;
      this.effectiveTier = 'balanced';
      changed = true;
    } else if (this.currentDpr > 1.5) {
      // Gentle step down (2.0 -> 1.5); never drop to blurry 1.0 in auto/balanced!
      this.currentDpr = 1.5;
      changed = true;
    }
    if (changed) {
      this.callbacks.onQualityChanged(this.effectiveTier, this.currentDpr, this.shadowsEnabled);
    }
  }

  private stepUp(): void {
    const targetDpr = Math.min(this.getNativeDpr(), 2.0);
    let changed = false;

    if (this.currentDpr + 0.05 < targetDpr) {
      this.currentDpr = Math.min(targetDpr, this.currentDpr + 0.5);
      changed = true;
    } else if (!this.isMobile && !this.shadowsEnabled) {
      this.shadowsEnabled = true;
      this.effectiveTier = 'ultra';
      changed = true;
    }
    if (changed) {
      this.callbacks.onQualityChanged(this.effectiveTier, this.currentDpr, this.shadowsEnabled);
    }
  }

  public getPerfStats(renderer: THREE.WebGLRenderer): WorldPerfStats {
    return {
      fps: this.rollingFps,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      dpr: Math.round(this.currentDpr * 100) / 100,
      qualityTier: this.effectiveTier,
    };
  }
}
