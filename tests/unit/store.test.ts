import { describe, expect, it, vi } from 'vitest';
import { getRenderClockSec, subscribeSimEvents, useGameStore } from '../../src/store/gameStore';
import type { SimEvent } from '../../src/types/commands';
import type { WorldBridgeHandle } from '../../src/types/world-bridge';

describe('Zustand gameStore integration', () => {
  it('dispatches commands immutably, emits events, forwards bridge calls, and roundtrips export/import', async () => {
    const store = useGameStore.getState();
    store.dispatch({ type: 'RESET_NEW_GAME', seed: 4242 });

    const received: SimEvent[] = [];
    const unsubscribe = subscribeSimEvents((events) => {
      received.push(...events);
    });

    const bridgeMock: WorldBridgeHandle = {
      focusSlot: vi.fn(),
      focusVessel: vi.fn(),
      focusBottleneck: vi.fn(),
      resetCamera: vi.fn(),
      setPlacementGhost: vi.fn(),
      setSelectedEntity: vi.fn(),
      setTutorialHighlight: vi.fn(),
      getPerfStats: vi.fn(() => ({
        fps: 60,
        drawCalls: 25,
        triangles: 12000,
        dpr: 1,
        qualityTier: 'balanced' as const,
      })),
    };

    store.registerWorldBridge(bridgeMock);
    store.setActiveView('construction');
    store.setBuyMode('next');
    store.setSelectedEntity({ kind: 'building', id: 'b_1' });
    store.setPlacementDefId('harbormaster_office');

    expect(useGameStore.getState().activeView).toBe('construction');
    expect(useGameStore.getState().buyMode).toBe('next');
    expect(bridgeMock.setSelectedEntity).toHaveBeenCalledWith('building', 'b_1');
    expect(bridgeMock.setPlacementGhost).toHaveBeenCalledWith('harbormaster_office', null);

    const prevStateRef = useGameStore.getState().state;
    const res = useGameStore.getState().dispatch({
      type: 'UPGRADE_BUILDING',
      buildingId: 'b_1',
      mode: 'x1',
    });

    expect(res.ok).toBe(true);
    expect(useGameStore.getState().state).not.toBe(prevStateRef);
    expect(useGameStore.getState().state.ports.nordhafen.buildings.b_1!.level).toBe(2);
    expect(received.some((e) => e.type === 'BUILDING_UPGRADED')).toBe(true);
    expect(getRenderClockSec()).toBe(useGameStore.getState().state.simClockSec);

    // Export and re-import through store helpers
    const exported = await useGameStore.getState().exportToString();
    useGameStore.getState().dispatch({ type: 'RESET_NEW_GAME', seed: 9999 });
    expect(useGameStore.getState().state.ports.nordhafen.buildings.b_1!.level).toBe(1);

    const imported = await useGameStore.getState().importFromString(exported);
    expect(imported.ok).toBe(true);
    expect(useGameStore.getState().state.ports.nordhafen.buildings.b_1!.level).toBe(2);

    unsubscribe();
    store.registerWorldBridge(null);
  });
});
