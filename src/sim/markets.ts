import { STAGE1_MARKETS, type MarketDef } from '../data/entities';
import type { GameState, MarketIndexId, MarketMetric } from '../types/state';

const MARKET_MIN = 0.72;
const MARKET_MAX = 1.45;
const MARKET_HISTORY_INTERVAL_SEC = 60;
const MARKET_HISTORY_MAX_SAMPLES = 24;

function clampMarket(value: number): number {
  return Math.max(MARKET_MIN, Math.min(MARKET_MAX, value));
}

/**
 * Evaluates a deterministic sinusoidal market price multiplier at `simClockSec`.
 * Formula: `I(t) = 1 + A * cos((2 * PI / periodSec) * t + phaseRad)`.
 */
export function evaluateMarketIndex(def: MarketDef, simClockSec: number): number {
  const omega = (2 * Math.PI) / def.periodSec;
  const raw = 1 + def.amplitude * Math.cos(omega * simClockSec + def.phaseRad);
  return clampMarket(raw);
}

/**
 * Computes the exact closed-form integral average of `evaluateMarketIndex` over `[t0, t1]`.
 *
 *   avg = 1 + (A / (omega * (t1 - t0))) * (sin(omega * t1 + phi) - sin(omega * t0 + phi))
 *
 * Used by analytical offline progress integration so long sessions match live market waves.
 */
export function averageMarketIndex(def: MarketDef, t0: number, t1: number): number {
  const dt = t1 - t0;
  if (Math.abs(dt) < 1e-6) {
    return evaluateMarketIndex(def, t0);
  }
  const omega = (2 * Math.PI) / def.periodSec;
  const sin1 = Math.sin(omega * t1 + def.phaseRad);
  const sin0 = Math.sin(omega * t0 + def.phaseRad);
  const avg = 1 + (def.amplitude / (omega * dt)) * (sin1 - sin0);
  return clampMarket(avg);
}

/**
 * Returns market directional trend (`-1` falling, `0` flat near inflection, `1` rising).
 */
export function evaluateMarketTrend(def: MarketDef, simClockSec: number): -1 | 0 | 1 {
  const omega = (2 * Math.PI) / def.periodSec;
  // Derivative of cos(theta) is -sin(theta)
  const slopeNorm = -Math.sin(omega * simClockSec + def.phaseRad);
  if (slopeNorm > 0.05) return 1;
  if (slopeNorm < -0.05) return -1;
  return 0;
}

/**
 * Seeds initial market metrics with a short trailing history so charts render immediately.
 */
export function createInitialMarkets(simClockSec = 0): Record<MarketIndexId, MarketMetric> {
  const result = {} as Record<MarketIndexId, MarketMetric>;
  const ids: MarketIndexId[] = ['seafood', 'general'];

  for (const id of ids) {
    const def = STAGE1_MARKETS[id];
    const history: number[] = [];
    for (let i = 11; i >= 0; i--) {
      const sampleTime = simClockSec - i * MARKET_HISTORY_INTERVAL_SEC;
      history.push(Math.round(evaluateMarketIndex(def, sampleTime) * 1000) / 1000);
    }
    result[id] = {
      current: evaluateMarketIndex(def, simClockSec),
      trend: evaluateMarketTrend(def, simClockSec),
      history,
    };
  }

  return result;
}

/**
 * Updates live market indices and appends history samples every 60 simulation seconds.
 */
export function updateMarkets(state: GameState, prevClockSec?: number): void {
  const nowSec = state.simClockSec;
  const prevSec = prevClockSec ?? nowSec - 1;
  const prevBucket = Math.floor(prevSec / MARKET_HISTORY_INTERVAL_SEC);
  const currBucket = Math.floor(nowSec / MARKET_HISTORY_INTERVAL_SEC);
  const crossedBuckets = Math.max(0, currBucket - prevBucket);

  const ids: MarketIndexId[] = ['seafood', 'general'];
  for (const id of ids) {
    const def = STAGE1_MARKETS[id];
    const metric = state.markets[id];
    metric.current = evaluateMarketIndex(def, nowSec);
    metric.trend = evaluateMarketTrend(def, nowSec);

    if (crossedBuckets > 0) {
      const samplesToAdd = Math.min(crossedBuckets, MARKET_HISTORY_MAX_SAMPLES);
      const startBucket = currBucket - samplesToAdd + 1;
      for (let b = startBucket; b <= currBucket; b++) {
        const sampleTime = b * MARKET_HISTORY_INTERVAL_SEC;
        metric.history.push(Math.round(evaluateMarketIndex(def, sampleTime) * 1000) / 1000);
      }
      if (metric.history.length > MARKET_HISTORY_MAX_SAMPLES) {
        metric.history.splice(0, metric.history.length - MARKET_HISTORY_MAX_SAMPLES);
      }
    }
  }
}
