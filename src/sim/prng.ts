/**
 * Deterministic 32-bit PRNG (Mulberry32) for the headless simulation layer.
 * Never uses Math.random(); all entropy flows through state.rngState.
 */

export interface RngCarrier {
  rngState: number;
}

/** Normalizes any numeric seed into a non-zero unsigned 32-bit integer. */
export function normalizeSeed(seed?: number): number {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    return 1337;
  }
  const normalized = (Math.floor(seed) >>> 0);
  return normalized === 0 ? 1337 : normalized;
}

/**
 * Advances `state.rngState` using Mulberry32 and returns a deterministic float in `[0, 1)`.
 */
export function nextRandom(state: RngCarrier): number {
  const next = (state.rngState + 0x6d2b79f5) | 0;
  state.rngState = next >>> 0;
  let t = Math.imul(next ^ (next >>> 15), next | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Returns a deterministic integer in the inclusive range `[min, max]`.
 */
export function randInt(state: RngCarrier, min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  if (hi <= lo) return lo;
  return lo + Math.floor(nextRandom(state) * (hi - lo + 1));
}

/**
 * Deterministically picks one element from a non-empty readonly array.
 */
export function pick<T>(state: RngCarrier, items: readonly T[]): T {
  if (items.length === 0) {
    throw new Error('Cannot pick from an empty array');
  }
  const idx = Math.floor(nextRandom(state) * items.length);
  const chosen = items[idx];
  if (chosen === undefined) {
    return items[0] as T;
  }
  return chosen;
}
