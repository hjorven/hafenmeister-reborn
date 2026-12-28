import type { SimEvent } from '../types/commands';
import type { UserSettings } from '../types/state';

export type SfxKind =
  | 'click'
  | 'place'
  | 'upgrade'
  | 'milestone'
  | 'settle'
  | 'priority'
  | 'error';

interface AmbientLayer {
  id: 'wellen' | 'moewen' | 'steg' | 'wind';
  url: string;
  baseWeight: number;
  nightMultiplier: number;
  buffer: AudioBuffer | null;
  source: AudioBufferSourceNode | null;
  gain: GainNode | null;
  loading: boolean;
}

type AudioSettingsSlice = Pick<UserSettings, 'soundEnabled' | 'ambientVolume' | 'sfxVolume'>;

/**
 * Modular 3-bus Web Audio manager (master -> ambient + sfx) for Hafenmeister Reborn.
 * Unlocks cleanly on first user gesture, loops & crossfades CC0 coastal recordings
 * from /audio/ambient/, and synthesizes restrained maritime UI foley.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  private soundEnabled = true;
  private ambientVolume = 0.55;
  private sfxVolume = 0.65;
  private nightFactor = 0;
  private unlocked = false;
  private disposed = false;

  private readonly ambientLayers: AmbientLayer[] = [
    {
      id: 'wellen',
      url: `${import.meta.env.BASE_URL}audio/ambient/wellen.mp3`,
      baseWeight: 0.42,
      nightMultiplier: 0.92,
      buffer: null,
      source: null,
      gain: null,
      loading: false,
    },
    {
      id: 'moewen',
      url: `${import.meta.env.BASE_URL}audio/ambient/moewen.mp3`,
      baseWeight: 0.24,
      nightMultiplier: 0.08, // Seagulls quiet down softly at night
      buffer: null,
      source: null,
      gain: null,
      loading: false,
    },
    {
      id: 'steg',
      url: `${import.meta.env.BASE_URL}audio/ambient/steg.mp3`,
      baseWeight: 0.2,
      nightMultiplier: 0.78,
      buffer: null,
      source: null,
      gain: null,
      loading: false,
    },
    {
      id: 'wind',
      url: `${import.meta.env.BASE_URL}audio/ambient/wind.mp3`,
      baseWeight: 0.18,
      nightMultiplier: 1.12,
      buffer: null,
      source: null,
      gain: null,
      loading: false,
    },
  ];

  constructor(initialSettings?: Partial<AudioSettingsSlice>) {
    if (initialSettings) {
      this.soundEnabled = initialSettings.soundEnabled ?? this.soundEnabled;
      this.ambientVolume = initialSettings.ambientVolume ?? this.ambientVolume;
      this.sfxVolume = initialSettings.sfxVolume ?? this.sfxVolume;
    }
    this.bindGestureUnlock();
  }

  private bindGestureUnlock(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointerdown', this.handleFirstGesture, { passive: true });
    window.addEventListener('touchstart', this.handleFirstGesture, { passive: true });
    window.addEventListener('keydown', this.handleFirstGesture, { passive: true });
  }

  private unbindGestureUnlock(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.handleFirstGesture);
    window.removeEventListener('touchstart', this.handleFirstGesture);
    window.removeEventListener('keydown', this.handleFirstGesture);
  }

  private handleFirstGesture = (): void => {
    void this.unlock();
  };

  public async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const AudioCtx =
        typeof window !== 'undefined'
          ? (window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext })
                .webkitAudioContext)
          : undefined;
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.ambientGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();

        this.ambientGain.connect(this.masterGain);
        this.sfxGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.syncBusGains(true);
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }

    if (!this.unlocked && this.ctx.state === 'running') {
      this.unlocked = true;
      this.unbindGestureUnlock();
      void this.startAmbientBeds();
    }
  }

  public applySettings(settings: AudioSettingsSlice): void {
    this.soundEnabled = settings.soundEnabled;
    this.ambientVolume = Math.max(0, Math.min(1, settings.ambientVolume));
    this.sfxVolume = Math.max(0, Math.min(1, settings.sfxVolume));
    this.syncBusGains(false);
    if (this.unlocked && this.soundEnabled) {
      void this.startAmbientBeds();
    }
  }

  public setDiurnalMood(nightFactor: number): void {
    const clamped = Math.max(0, Math.min(1, nightFactor));
    if (Math.abs(clamped - this.nightFactor) < 0.02) return;
    this.nightFactor = clamped;
    this.updateAmbientLayerCrossfades();
  }

  private syncBusGains(immediate: boolean): void {
    if (!this.ctx || !this.masterGain || !this.ambientGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.soundEnabled ? 1.0 : 0.0;
    const ambTarget = this.ambientVolume * 0.85;
    const sfxTarget = this.sfxVolume * 0.9;

    if (immediate) {
      this.masterGain.gain.setValueAtTime(masterTarget, now);
      this.ambientGain.gain.setValueAtTime(ambTarget, now);
      this.sfxGain.gain.setValueAtTime(sfxTarget, now);
    } else {
      this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.08);
      this.ambientGain.gain.setTargetAtTime(ambTarget, now, 0.15);
      this.sfxGain.gain.setTargetAtTime(sfxTarget, now, 0.06);
    }
  }

  private async startAmbientBeds(): Promise<void> {
    if (!this.ctx || !this.ambientGain || this.disposed) return;

    await Promise.all(
      this.ambientLayers.map(async (layer) => {
        if (layer.source || layer.loading || this.disposed) return;
        layer.loading = true;
        try {
          if (!layer.buffer) {
            const response = await fetch(layer.url);
            if (!response.ok) return;
            const arrayBuf = await response.arrayBuffer();
            if (this.disposed || !this.ctx) return;
            layer.buffer = await this.ctx.decodeAudioData(arrayBuf);
          }
          if (this.disposed || !this.ctx || !this.ambientGain || !layer.buffer) return;

          const gain = this.ctx.createGain();
          const targetGain = this.computeLayerWeight(layer);
          const now = this.ctx.currentTime;
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(targetGain, now + 1.8);
          gain.connect(this.ambientGain);

          const src = this.ctx.createBufferSource();
          src.buffer = layer.buffer;
          src.loop = true;
          src.connect(gain);
          // Slight staggered start offset so layers never sound mechanically aligned
          const offset = (layer.baseWeight * 3.7) % Math.max(0.5, layer.buffer.duration);
          src.start(0, offset);

          layer.gain = gain;
          layer.source = src;
        } catch {
          // Gracefully ignore missing/unplayable audio in restricted environments
        } finally {
          layer.loading = false;
        }
      }),
    );
  }

  private computeLayerWeight(layer: AmbientLayer): number {
    const moodMult = 1 + (layer.nightMultiplier - 1) * this.nightFactor;
    return Math.max(0.001, layer.baseWeight * moodMult);
  }

  private updateAmbientLayerCrossfades(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const layer of this.ambientLayers) {
      if (layer.gain) {
        layer.gain.gain.setTargetAtTime(this.computeLayerWeight(layer), now, 0.85);
      }
    }
  }

  public handleSimEvents(events: SimEvent[]): void {
    if (!events.length) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'BUILDING_BUILT':
          this.playSfx('place');
          break;
        case 'BUILDING_UPGRADED':
          this.playSfx(ev.milestoneHit ? 'milestone' : 'upgrade');
          break;
        case 'VESSEL_PRIORITIZED':
          this.playSfx('priority');
          break;
        case 'CONTRACT_COMPLETED':
        case 'STAGE2_READY':
        case 'PROCESSING_UNLOCKED':
          this.playSfx('milestone');
          break;
        case 'VESSEL_SETTLED':
        case 'BRIDGE_GRANT_CLAIMED':
          this.playSfx('settle');
          break;
        case 'MANAGER_HIRED':
        case 'MANAGER_SKILL_ACTIVATED':
          this.playSfx('upgrade');
          break;
        default:
          break;
      }
    }
  }

  public playSfx(kind: SfxKind): void {
    if (this.disposed || !this.soundEnabled || this.sfxVolume <= 0.001) return;
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    switch (kind) {
      case 'click':
        this.synthBrassClick(now);
        break;
      case 'place':
        this.synthPlacementSnap(now);
        break;
      case 'upgrade':
        this.synthUpgradeChord(now);
        break;
      case 'milestone':
        this.synthShipsBell(now);
        break;
      case 'settle':
        this.synthSettleChime(now);
        break;
      case 'priority':
        this.synthPriorityPing(now);
        break;
      case 'error':
        this.synthMutedKnock(now);
        break;
    }
  }

  private synthBrassClick(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.045);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.055);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  private synthPlacementSnap(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    // Tactile timber/stone low thump
    const low = this.ctx.createOscillator();
    const lowGain = this.ctx.createGain();
    low.type = 'sine';
    low.frequency.setValueAtTime(165, t);
    low.frequency.exponentialRampToValueAtTime(68, t + 0.11);
    lowGain.gain.setValueAtTime(0.001, t);
    lowGain.gain.linearRampToValueAtTime(0.26, t + 0.008);
    lowGain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    low.connect(lowGain);
    lowGain.connect(this.sfxGain);
    low.start(t);
    low.stop(t + 0.14);

    // Crisp architectural snap click
    const hi = this.ctx.createOscillator();
    const hiGain = this.ctx.createGain();
    hi.type = 'triangle';
    hi.frequency.setValueAtTime(640, t + 0.02);
    hi.frequency.exponentialRampToValueAtTime(980, t + 0.08);
    hiGain.gain.setValueAtTime(0.001, t + 0.02);
    hiGain.gain.linearRampToValueAtTime(0.14, t + 0.028);
    hiGain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    hi.connect(hiGain);
    hiGain.connect(this.sfxGain);
    hi.start(t + 0.02);
    hi.stop(t + 0.13);
  }

  private synthUpgradeChord(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    // Rising warm nautical major triad (C5 - E5 - G5)
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = t + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.36);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  private synthShipsBell(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    // Authentic maritime double-strike brass ship's bell with metallic partials
    const strikes = [0, 0.24];
    const partials: Array<[number, number, number]> = [
      // [freqHz, amplitude, decaySec]
      [880, 0.16, 1.05],
      [1760, 0.09, 0.72],
      [2420, 0.06, 0.48],
      [3510, 0.035, 0.28],
    ];

    for (const offset of strikes) {
      const start = t + offset;
      for (const [freq, amp, decay] of partials) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);

        gain.gain.setValueAtTime(0.0005, start);
        gain.gain.linearRampToValueAtTime(amp, start + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0006, start + decay);

        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(start);
        osc.stop(start + decay + 0.02);
      }
    }
  }

  private synthSettleChime(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const notes = [587.33, 880.0];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = t + idx * 0.07;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.095, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.24);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  private synthPriorityPing(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, t);
    osc.frequency.exponentialRampToValueAtTime(1108.73, t + 0.12);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.26);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.28);
  }

  private synthMutedKnock(t: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, t);
    osc.frequency.exponentialRampToValueAtTime(110, t + 0.09);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  public dispose(): void {
    this.disposed = true;
    this.unbindGestureUnlock();

    for (const layer of this.ambientLayers) {
      if (layer.source) {
        try {
          layer.source.stop();
        } catch {
          // Ignore already stopped sources
        }
        layer.source.disconnect();
        layer.source = null;
      }
      if (layer.gain) {
        layer.gain.disconnect();
        layer.gain = null;
      }
      layer.buffer = null;
    }

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.ambientGain = null;
    this.sfxGain = null;
  }
}
