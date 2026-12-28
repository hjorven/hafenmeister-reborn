import { STAGE1_CONSTANTS } from '../data/buildings';
import { STAGE1_MANAGERS, STAGE1_MARKETS } from '../data/entities';
import type {
  GameState,
  MarketIndexId,
  MarketMetric,
  OfflineSummary,
  ThroughputLink,
} from '../types/state';
import {
  computePortEconomy,
  computeTargetReputation,
  EMERGENCY_FURLOUGH_RATIO,
  stepReputationEma,
} from './economy';
import { averageMarketIndex, updateMarkets } from './markets';
import { getActiveBerthSlots, reseedVesselsForOffline } from './vessels';

export const OFFLINE_MIN_ELAPSED_SEC = 30;
export const OFFLINE_STAGE1_MAX_CAP_SEC = 8 * 3600; // 8 hours max in Stage 1
const MAX_SEGMENT_DURATION_SEC = 1800; // 30-minute max analytical segment
const DIURNAL_CYCLE_SEC = 720;

/**
 * Computes maximum offline progression cap (seconds) for Stage 1:
 * Base 4h + Harbormaster Office bonus + hired manager bonuses, capped at 8h.
 */
export function getOfflineCapSec(state: GameState): number {
  const port = state.ports.nordhafen;
  let capSec = STAGE1_CONSTANTS.offlineBaseCapSec; // 4h base

  for (const building of Object.values(port.buildings)) {
    if (!building.enabled) continue;
    if (building.defId === 'harbormaster_office') {
      const officeBonus = Math.min(2 * 3600, 3600 + (building.level - 1) * 900);
      capSec += officeBonus;
    }
  }

  for (const mgr of Object.values(state.managers)) {
    if (mgr.hired) {
      capSec += 3600; // +1h per hired manager
    }
  }

  return Math.min(OFFLINE_STAGE1_MAX_CAP_SEC, capSec);
}

/**
 * Computes offline earning efficiency (`0.45..0.85`):
 * Base 45% + Harbormaster Office (+5%) + hired manager `offlineEffBonus`.
 */
export function getOfflineEfficiency(state: GameState): number {
  const port = state.ports.nordhafen;
  let eff = STAGE1_CONSTANTS.offlineBaseEfficiency;

  for (const building of Object.values(port.buildings)) {
    if (building.enabled && building.defId === 'harbormaster_office') {
      eff += 0.05;
    }
  }

  for (const mgr of Object.values(state.managers)) {
    if (!mgr.hired) continue;
    const def = STAGE1_MANAGERS[mgr.id];
    if (def) {
      eff += def.offlineEffBonus;
    }
  }

  return Math.max(0.45, Math.min(0.85, Math.round(eff * 1000) / 1000));
}

function buildIntegrationBoundaries(
  state: GameState,
  t0: number,
  t1: number,
): number[] {
  const points = new Set<number>([t0, t1]);

  // Split precisely at active manager skill expiry timestamps inside (t0, t1)
  for (const mgr of Object.values(state.managers)) {
    if (mgr.hired && mgr.skillActiveUntilSec > t0 && mgr.skillActiveUntilSec < t1) {
      points.add(mgr.skillActiveUntilSec);
    }
  }

  // Subdivide long intervals into <= 30-minute segments for crisp accuracy
  const sortedInitial = Array.from(points).sort((a, b) => a - b);
  const boundaries: number[] = [t0];

  for (let i = 0; i < sortedInitial.length - 1; i++) {
    const start = sortedInitial[i]!;
    const end = sortedInitial[i + 1]!;
    const span = end - start;
    if (span <= 0) continue;
    const steps = Math.max(1, Math.ceil(span / MAX_SEGMENT_DURATION_SEC));
    const stepSize = span / steps;
    for (let s = 1; s <= steps; s++) {
      boundaries.push(s === steps ? end : start + stepSize * s);
    }
  }

  return boundaries;
}

/**
 * Applies bounded, analytical offline progress using exact closed-form cosine
 * market averages (`averageMarketIndex`), segmented across manager skill expiries,
 * with backward clock skew protection (`highWaterUtcMs`) and Emergency Furlough safety.
 *
 * Returns `null` if elapsed time is below 30s or backward/invalid.
 */
export function applyOfflineProgress(
  state: GameState,
  nowUtcMs: number,
): OfflineSummary | null {
  if (!Number.isFinite(nowUtcMs) || nowUtcMs <= 0) {
    return null;
  }

  const refUtcMs = Math.max(state.telemetry.lastSavedUtcMs, state.telemetry.highWaterUtcMs);
  state.telemetry.highWaterUtcMs = Math.max(state.telemetry.highWaterUtcMs, nowUtcMs);

  // Backward clock skew protection or first-ever unsaved session
  if (refUtcMs <= 0 || nowUtcMs <= refUtcMs) {
    return null;
  }

  const elapsedSec = (nowUtcMs - refUtcMs) / 1000;
  if (elapsedSec < OFFLINE_MIN_ELAPSED_SEC) {
    return null;
  }

  const port = state.ports.nordhafen;
  const capSec = getOfflineCapSec(state);
  const cappedSec = Math.min(elapsedSec, capSec);
  const efficiency = getOfflineEfficiency(state);

  const t0 = state.simClockSec;
  const t1 = t0 + cappedSec;
  const boundaries = buildIntegrationBoundaries(state, t0, t1);

  let grossEarned = 0;
  let opexPaid = 0;
  let netEarned = 0;
  let totalUnitsHandled = 0;
  let furloughTriggered = false;

  const bottleneckDurations: Record<ThroughputLink, number> = {
    approach: 0,
    quay: 0,
    yard: 0,
    hinterland: 0,
  };

  const originalReputation = port.reputation;
  let runningRep = originalReputation;

  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i]!;
    const segEnd = boundaries[i + 1]!;
    const segSec = segEnd - segStart;
    if (segSec <= 0) continue;

    const segMid = (segStart + segEnd) / 2;

    const avgMarkets: Record<MarketIndexId, MarketMetric> = {
      seafood: {
        current: averageMarketIndex(STAGE1_MARKETS.seafood, segStart, segEnd),
        trend: 0,
        history: state.markets.seafood.history,
      },
      general: {
        current: averageMarketIndex(STAGE1_MARKETS.general, segStart, segEnd),
        trend: 0,
        history: state.markets.general.history,
      },
    };

    // Estimate reputation EMA across this segment using midpoint reputation
    port.reputation = runningRep;
    const preEcon = computePortEconomy(port, avgMarkets, state.managers, segMid);
    port.rates = preEcon.rates;
    port.ledger = preEcon.ledger;
    const segTargetRep = computeTargetReputation(port, state.managers);
    const nextRep = stepReputationEma(runningRep, segTargetRep, segSec);
    port.reputation = (runningRep + nextRep) / 2;

    const econ = computePortEconomy(port, avgMarkets, state.managers, segMid);
    runningRep = nextRep;

    const segGrossPerMin = Math.max(0, econ.ledger.grossPerMin - econ.ledger.contractsPerMin);
    const maxSafeOpex = segGrossPerMin * EMERGENCY_FURLOUGH_RATIO;
    const segOpexPerMin = Math.min(econ.ledger.opexPerMin, maxSafeOpex);

    if (econ.ledger.furloughActive || econ.ledger.opexPerMin > maxSafeOpex) {
      furloughTriggered = true;
    }

    const segGross = (segGrossPerMin / 60) * segSec * efficiency;
    const segOpex = (segOpexPerMin / 60) * segSec * efficiency;
    const segNet = Math.max(0, segGross - segOpex);

    grossEarned += segGross;
    opexPaid += segOpex;
    netEarned += segNet;
    totalUnitsHandled += (econ.rates.effectiveThroughput / 60) * segSec * efficiency;
    bottleneckDurations[econ.rates.bottleneckLink] += segSec;
  }

  // Pick dominant bottleneck across offline window
  let topBottleneck: ThroughputLink = 'approach';
  let maxBottleneckSec = -1;
  const links: ThroughputLink[] = ['approach', 'quay', 'yard', 'hinterland'];
  for (const link of links) {
    if (bottleneckDurations[link] > maxBottleneckSec) {
      maxBottleneckSec = bottleneckDurations[link];
      topBottleneck = link;
    }
  }

  const activeBerths = getActiveBerthSlots(port).length;
  const vesselsHandled =
    activeBerths > 0 && totalUnitsHandled > 0
      ? Math.max(1, Math.round(totalUnitsHandled / 6.35))
      : 0;

  // Apply mutations cleanly to GameState
  const prevClock = state.simClockSec;
  state.simClockSec = t1;
  state.dayTimeSec = (state.dayTimeSec + cappedSec) % DIURNAL_CYCLE_SEC;
  state.cash += netEarned;
  state.lifetimeRevenue += grossEarned;
  port.totalVesselsServiced += vesselsHandled;
  port.totalUnitsHandled += Math.round(totalUnitsHandled);
  port.reputation = runningRep;

  // Advance markets and final economy snapshot
  updateMarkets(state, prevClock);
  const refreshed = computePortEconomy(port, state.markets, state.managers, state.simClockSec);
  port.rates = refreshed.rates;
  port.ledger = refreshed.ledger;
  port.yardCapacityUnits = refreshed.yardCapacityUnits;

  // Expire any stale contracts whose deadlines passed while offline
  for (const contract of port.contracts) {
    if (
      (contract.status === 'active' || contract.status === 'offered') &&
      state.simClockSec >= contract.expiresAtSec
    ) {
      contract.status = 'expired';
    }
  }
  port.contracts = port.contracts.filter(
    (c) => c.status === 'offered' || c.status === 'active',
  );

  // Re-seed vessels cleanly onto current simClockSec splines
  reseedVesselsForOffline(state);

  // Update telemetry
  state.telemetry.lastSavedUtcMs = nowUtcMs;
  state.telemetry.highWaterUtcMs = Math.max(state.telemetry.highWaterUtcMs, nowUtcMs);

  if (
    !port.stage2ReadyNotified &&
    state.cash >= STAGE1_CONSTANTS.stage2CharterCash &&
    port.reputation >= STAGE1_CONSTANTS.stage2CharterRep
  ) {
    port.stage2ReadyNotified = true;
  }

  return {
    elapsedSec,
    cappedSec,
    capSec,
    efficiency,
    grossEarned: Math.round(grossEarned * 100) / 100,
    opexPaid: Math.round(opexPaid * 100) / 100,
    netEarned: Math.round(netEarned * 100) / 100,
    vesselsHandled,
    topBottleneck,
    furloughTriggered,
  };
}
