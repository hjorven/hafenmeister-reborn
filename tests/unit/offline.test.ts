import { describe, expect, it } from 'vitest';
import { STAGE1_MARKETS } from '../../src/data/entities';
import { applyCommand, createInitialGameState, stepSimulation } from '../../src/sim/engine';
import { averageMarketIndex, evaluateMarketIndex } from '../../src/sim/markets';
import {
  applyOfflineProgress,
  getOfflineCapSec,
  getOfflineEfficiency,
  OFFLINE_STAGE1_MAX_CAP_SEC,
} from '../../src/sim/offline';

describe('Closed-form market integral parity', () => {
  it('matches high-resolution numerical integration and equals 1.0 over a full period', () => {
    const def = STAGE1_MARKETS.seafood;

    // Full period average must be exactly 1.0
    expect(averageMarketIndex(def, 1234, 1234 + def.periodSec)).toBeCloseTo(1.0, 10);

    // Partial arbitrary window parity vs 1s midpoint Riemann sum
    const t0 = 420;
    const t1 = 420 + 3700;
    const analytical = averageMarketIndex(def, t0, t1);

    let sum = 0;
    const steps = t1 - t0;
    for (let i = 0; i < steps; i++) {
      sum += evaluateMarketIndex(def, t0 + i + 0.5);
    }
    const numerical = sum / steps;

    expect(analytical).toBeCloseTo(numerical, 5);
  });
});

describe('Offline progression safety, caps, and parity', () => {
  it('rejects backward clock skew and preserves highWaterUtcMs', () => {
    const state = createInitialGameState(201);
    state.telemetry.lastSavedUtcMs = 1_700_000_000_000;
    state.telemetry.highWaterUtcMs = 1_700_000_600_000;
    const initialCash = state.cash;

    // Clock moved backward relative to highWaterUtcMs
    const summary = applyOfflineProgress(state, 1_700_000_300_000);
    expect(summary).toBeNull();
    expect(state.cash).toBe(initialCash);
    expect(state.telemetry.highWaterUtcMs).toBe(1_700_000_600_000);
  });

  it('ignores sub-30s absences', () => {
    const state = createInitialGameState(202);
    const t0 = 1_700_000_000_000;
    state.telemetry.lastSavedUtcMs = t0;
    state.telemetry.highWaterUtcMs = t0;

    expect(applyOfflineProgress(state, t0 + 29_000)).toBeNull();
  });

  it('enforces Stage 1 offline cap scaling from 4h base up to 8h max', () => {
    const state = createInitialGameState(203);
    expect(getOfflineCapSec(state)).toBe(4 * 3600);
    expect(getOfflineEfficiency(state)).toBe(0.45);

    // Simulate 12h away with base 4h cap
    const t0 = 1_700_000_000_000;
    state.telemetry.lastSavedUtcMs = t0;
    state.telemetry.highWaterUtcMs = t0;
    const summary = applyOfflineProgress(state, t0 + 12 * 3600 * 1000);

    expect(summary).not.toBeNull();
    expect(summary!.cappedSec).toBe(4 * 3600);
    expect(summary!.capSec).toBe(4 * 3600);
    expect(summary!.netEarned).toBeGreaterThan(0);

    // Build Harbormaster Office Lv 5 + hire both managers -> reaches 8h cap
    state.cash = 50_000;
    applyCommand(state, {
      type: 'BUILD_STRUCTURE',
      defId: 'harbormaster_office',
      slotId: 'yard_office',
    });
    const office = Object.values(state.ports.nordhafen.buildings).find(
      (b) => b.defId === 'harbormaster_office',
    )!;
    office.level = 5;
    applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'lukas_weber' });
    applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'klara_brandt' });

    expect(getOfflineCapSec(state)).toBe(OFFLINE_STAGE1_MAX_CAP_SEC);
    expect(getOfflineEfficiency(state)).toBeCloseTo(0.65, 3);
  });

  it('matches live stepped simulation within tight parity scaled by offlineEfficiency', () => {
    const durationSec = 1800; // 30 minutes
    const baseMs = 1_700_000_000_000;

    const liveState = createInitialGameState(204);
    const offlineState = createInitialGameState(204);

    // Freeze reputation at identical value or compare net earned over 30m
    // Step live for 30 min (no contracts accepted, no priority clicks)
    const liveStartCash = liveState.cash;
    for (let t = 0; t < durationSec; t++) {
      stepSimulation(liveState, 1);
    }
    const liveNetEarned = liveState.cash - liveStartCash;

    offlineState.telemetry.lastSavedUtcMs = baseMs;
    offlineState.telemetry.highWaterUtcMs = baseMs;
    const eff = getOfflineEfficiency(offlineState);
    const summary = applyOfflineProgress(offlineState, baseMs + durationSec * 1000);

    expect(summary).not.toBeNull();
    expect(summary!.cappedSec).toBe(durationSec);

    // Offline netEarned should closely track liveNetEarned * eff (within 15% accounting for live rep EMA drift & discrete vessel bursts)
    const expectedScaled = liveNetEarned * eff;
    const relativeDiff = Math.abs(summary!.netEarned - expectedScaled) / expectedScaled;
    expect(relativeDiff).toBeLessThan(0.15);

    // Vessels must be cleanly re-seeded onto the new simClockSec
    for (const vessel of Object.values(offlineState.ports.nordhafen.vessels)) {
      expect(Math.abs(offlineState.simClockSec - vessel.phaseStartedAtSec)).toBeLessThan(60);
    }
  });

  it('segments across active manager skill expiry and enforces Emergency Furlough safely', () => {
    const state = createInitialGameState(205);
    state.cash = 10_000;
    applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'lukas_weber' });
    applyCommand(state, { type: 'ACTIVATE_MANAGER_SKILL', managerId: 'lukas_weber' });

    // Overbuild yard massively to trigger Emergency Furlough
    state.ports.nordhafen.buildings.b_3!.level = 80;

    const t0 = 1_700_000_000_000;
    state.telemetry.lastSavedUtcMs = t0;
    state.telemetry.highWaterUtcMs = t0;

    const summary = applyOfflineProgress(state, t0 + 3600 * 1000);
    expect(summary).not.toBeNull();
    expect(summary!.furloughTriggered).toBe(true);
    expect(summary!.netEarned).toBeGreaterThan(0);
    expect(summary!.opexPaid).toBeLessThanOrEqual(summary!.grossEarned * 0.851);
  });
});
