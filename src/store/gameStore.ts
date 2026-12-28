import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import {
  clearSavedGame,
  exportSaveString,
  importSaveString,
  loadGame,
  saveGame,
  subscribeTabSync,
} from '../persistence/storage';
import { applyCommand, createInitialGameState, stepSimulation } from '../sim/engine';
import { applyOfflineProgress } from '../sim/offline';
import type { CommandResult, SimCommand, SimEvent } from '../types/commands';
import type {
  BuyMode,
  GameState,
  GameViewId,
  OfflineSummary,
} from '../types/state';
import type { WorldBridgeHandle, WorldPickPayload } from '../types/world-bridge';

const FIXED_TICK_SEC = 1.0;
const MAX_FRAME_DELTA_SEC = 0.25;
const AUTOSAVE_INTERVAL_MS = 15_000;
const MAX_NOTIFICATION_LOG = 50;

export interface ToastNotification {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
  timestampMs: number;
}

export type SimEventListener = (events: SimEvent[]) => void;

// Module-level smooth render clock & event bus so 3D WorldEngine and AudioEngine
// run at 60 fps without triggering React re-renders.
let renderClockSec = 0;
let autosaveDirty = false;
let lastSaveUtcMs = 0;
let toastCounter = 0;
const simEventListeners = new Set<SimEventListener>();

/**
 * Returns the continuous, frame-interpolated simulation clock (seconds) for
 * 60 fps 3D vessel spline & diurnal sun interpolation without touching React state.
 */
export function getRenderClockSec(): number {
  return renderClockSec;
}

/**
 * Subscribes to discrete simulation events (`VESSEL_SETTLED`, `BUILDING_BUILT`, etc.)
 * for audio and 3D particle VFX triggers.
 */
export function subscribeSimEvents(listener: SimEventListener): () => void {
  simEventListeners.add(listener);
  return () => {
    simEventListeners.delete(listener);
  };
}

function emitSimEvents(events: SimEvent[]): void {
  if (events.length === 0) return;
  for (const listener of simEventListeners) {
    try {
      listener(events);
    } catch {
      // Isolate downstream listener errors from simulation loop
    }
  }
}

function toastFromEvents(events: SimEvent[]): Omit<ToastNotification, 'id' | 'timestampMs'> | null {
  for (const ev of events) {
    switch (ev.type) {
      case 'STAGE2_READY':
        return {
          tone: 'success',
          title: 'stage2.readyTitle',
          detail: 'stage2.readyDetail',
        };
      case 'CONTRACT_COMPLETED':
        return {
          tone: 'success',
          title: 'toast.contractCompleted',
          detail: `+€${Math.round(ev.rewardCash)} · +${ev.rewardRep.toFixed(2)}★`,
        };
      case 'PROCESSING_UNLOCKED':
        return {
          tone: 'success',
          title: 'toast.processingUnlocked',
        };
      case 'BRIDGE_GRANT_CLAIMED':
        return {
          tone: 'info',
          title: 'toast.bridgeGrantClaimed',
          detail: `+€${Math.round(ev.amount)}`,
        };
      case 'BUILDING_UPGRADED':
        if (ev.milestoneHit) {
          return {
            tone: 'success',
            title: 'toast.milestoneReached',
            detail: `Lv ${ev.newLevel}`,
          };
        }
        break;
      default:
        break;
    }
  }
  return null;
}

export interface GameStore {
  state: GameState;
  activeView: GameViewId;
  selectedEntity: WorldPickPayload;
  placementDefId: string | null;
  buyMode: BuyMode;
  offlineSummary: OfflineSummary | null;
  activeToast: ToastNotification | null;
  notificationLog: ToastNotification[];
  worldBridge: WorldBridgeHandle | null;
  simAccumulator: number;
  hydrated: boolean;

  dispatch: (cmd: SimCommand) => CommandResult;
  setActiveView: (view: GameViewId) => void;
  setSelectedEntity: (payload: WorldPickPayload) => void;
  setPlacementDefId: (defId: string | null) => void;
  setBuyMode: (mode: BuyMode) => void;
  dismissOfflineSummary: () => void;
  pushToast: (toast: Omit<ToastNotification, 'id' | 'timestampMs'>) => void;
  dismissToast: () => void;
  registerWorldBridge: (handle: WorldBridgeHandle | null) => void;
  hydrateFromStorage: () => Promise<void>;
  saveNow: () => Promise<void>;
  exportToString: () => Promise<string>;
  importFromString: (encoded: string) => Promise<{ ok: boolean; error?: string }>;
  startRuntimeLoop: () => () => void;
}

const initialState = createInitialGameState(1337, 'de');
renderClockSec = initialState.simClockSec;

export const useGameStore = create<GameStore>()(
  subscribeWithSelector((set, get) => ({
    state: initialState,
    activeView: 'harbor',
    selectedEntity: { kind: 'none', id: null },
    placementDefId: null,
    buyMode: 'x1',
    offlineSummary: null,
    activeToast: null,
    notificationLog: [],
    worldBridge: null,
    simAccumulator: 0,
    hydrated: false,

    dispatch(cmd: SimCommand): CommandResult {
      const nextState = structuredClone(get().state);
      const result = applyCommand(nextState, cmd);

      if (!result.ok) {
        if (result.error) {
          get().pushToast({ tone: 'error', title: result.error });
        }
        return result;
      }

      renderClockSec = nextState.simClockSec;
      autosaveDirty = true;

      const patch: Partial<GameStore> = { state: nextState };
      if (cmd.type === 'BUILD_STRUCTURE') {
        patch.placementDefId = null;
        get().worldBridge?.setPlacementGhost(null, null);
      } else if (cmd.type === 'RESET_NEW_GAME') {
        patch.selectedEntity = { kind: 'none', id: null };
        patch.placementDefId = null;
        patch.offlineSummary = null;
        patch.simAccumulator = 0;
        get().worldBridge?.setSelectedEntity('none', null);
        get().worldBridge?.setPlacementGhost(null, null);
        void clearSavedGame();
      }

      set(patch);
      emitSimEvents(result.events);

      const toast = toastFromEvents(result.events);
      if (toast) {
        get().pushToast(toast);
      }

      return result;
    },

    setActiveView(view: GameViewId): void {
      set({ activeView: view });
    },

    setSelectedEntity(payload: WorldPickPayload): void {
      set({ selectedEntity: payload });
      get().worldBridge?.setSelectedEntity(payload.kind, payload.id);
    },

    setPlacementDefId(defId: string | null): void {
      set({ placementDefId: defId });
      get().worldBridge?.setPlacementGhost(defId, null);
    },

    setBuyMode(mode: BuyMode): void {
      set({ buyMode: mode });
    },

    dismissOfflineSummary(): void {
      set({ offlineSummary: null });
    },

    pushToast(toast: Omit<ToastNotification, 'id' | 'timestampMs'>): void {
      toastCounter += 1;
      const entry: ToastNotification = {
        ...toast,
        id: `toast_${toastCounter}`,
        timestampMs: Date.now(),
      };
      set((prev) => ({
        activeToast: entry,
        notificationLog: [entry, ...prev.notificationLog].slice(0, MAX_NOTIFICATION_LOG),
      }));
    },

    dismissToast(): void {
      set({ activeToast: null });
    },

    registerWorldBridge(handle: WorldBridgeHandle | null): void {
      set({ worldBridge: handle });
      if (handle) {
        const { selectedEntity, placementDefId } = get();
        handle.setSelectedEntity(selectedEntity.kind, selectedEntity.id);
        handle.setPlacementGhost(placementDefId, null);
      }
    },

    async hydrateFromStorage(): Promise<void> {
      const loaded = await loadGame();
      if (!loaded) {
        const current = structuredClone(get().state);
        const nowMs = Date.now();
        current.telemetry.lastSavedUtcMs = nowMs;
        current.telemetry.highWaterUtcMs = nowMs;
        renderClockSec = current.simClockSec;
        lastSaveUtcMs = nowMs;
        set({ state: current, hydrated: true });
        return;
      }

      const nextState = structuredClone(loaded);
      const summary = applyOfflineProgress(nextState, Date.now());
      renderClockSec = nextState.simClockSec;
      lastSaveUtcMs = Date.now();
      autosaveDirty = summary !== null;

      set({
        state: nextState,
        offlineSummary: summary,
        hydrated: true,
        simAccumulator: 0,
      });

      if (summary) {
        await saveGame(nextState);
        autosaveDirty = false;
      }
    },

    async saveNow(): Promise<void> {
      const current = get().state;
      await saveGame(current);
      lastSaveUtcMs = Date.now();
      autosaveDirty = false;
    },

    async exportToString(): Promise<string> {
      return exportSaveString(get().state);
    },

    async importFromString(encoded: string): Promise<{ ok: boolean; error?: string }> {
      const result = await importSaveString(encoded);
      if (!result.ok) {
        get().pushToast({ tone: 'error', title: result.error });
        return { ok: false, error: result.error };
      }

      const imported = structuredClone(result.state);
      const nowMs = Date.now();
      imported.telemetry.lastSavedUtcMs = nowMs;
      imported.telemetry.highWaterUtcMs = Math.max(imported.telemetry.highWaterUtcMs, nowMs);
      renderClockSec = imported.simClockSec;
      autosaveDirty = false;

      set({
        state: imported,
        offlineSummary: null,
        selectedEntity: { kind: 'none', id: null },
        placementDefId: null,
        simAccumulator: 0,
      });
      await saveGame(imported);
      lastSaveUtcMs = nowMs;
      get().pushToast({ tone: 'success', title: 'toast.saveImported' });
      return { ok: true };
    },

    startRuntimeLoop(): () => void {
      let rafId: number | null = null;
      let stopped = false;
      let lastPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let accumulator = get().simAccumulator;

      const flushAutosave = (): void => {
        if (!autosaveDirty) return;
        void get().saveNow();
      };

      const onVisibilityChange = (): void => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          flushAutosave();
        }
      };

      const onBeforeUnload = (): void => {
        flushAutosave();
      };

      const unsubscribeTabSync = subscribeTabSync(() => {
        // Another tab saved newer state: reload cleanly on next visibility focus
        void get().hydrateFromStorage();
      });

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('beforeunload', onBeforeUnload);
      }

      const frame = (nowPerfMs: number): void => {
        if (stopped) return;

        const rawDeltaSec = Math.max(0, (nowPerfMs - lastPerfMs) / 1000);
        lastPerfMs = nowPerfMs;
        const clampedDeltaSec = Math.min(MAX_FRAME_DELTA_SEC, rawDeltaSec);

        const currentState = get().state;
        const speed = currentState.speed;

        if (speed > 0) {
          accumulator += clampedDeltaSec * speed;

          if (accumulator >= FIXED_TICK_SEC) {
            const ticks = Math.min(12, Math.floor(accumulator / FIXED_TICK_SEC));
            accumulator -= ticks * FIXED_TICK_SEC;

            const nextState = structuredClone(currentState);
            const allEvents: SimEvent[] = [];

            for (let t = 0; t < ticks; t++) {
              const tickEvents = stepSimulation(nextState, FIXED_TICK_SEC);
              if (tickEvents.length > 0) {
                allEvents.push(...tickEvents);
              }
            }

            autosaveDirty = true;
            renderClockSec = nextState.simClockSec + accumulator;

            set({
              state: nextState,
              simAccumulator: accumulator,
            });

            if (allEvents.length > 0) {
              emitSimEvents(allEvents);
              const toast = toastFromEvents(allEvents);
              if (toast) {
                get().pushToast(toast);
              }
            }
          } else {
            // Smooth 60 fps interpolation clock without triggering React re-renders
            renderClockSec = currentState.simClockSec + accumulator;
          }
        } else {
          renderClockSec = currentState.simClockSec;
        }

        // Debounced 15s autosave
        const nowUtcMs = Date.now();
        if (autosaveDirty && nowUtcMs - lastSaveUtcMs >= AUTOSAVE_INTERVAL_MS) {
          lastSaveUtcMs = nowUtcMs;
          void get().saveNow();
        }

        if (typeof requestAnimationFrame !== 'undefined') {
          rafId = requestAnimationFrame(frame);
        }
      };

      if (typeof requestAnimationFrame !== 'undefined') {
        rafId = requestAnimationFrame(frame);
      }

      return () => {
        stopped = true;
        if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
          cancelAnimationFrame(rafId);
        }
        unsubscribeTabSync();
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('beforeunload', onBeforeUnload);
        }
      };
    },
  })),
);
