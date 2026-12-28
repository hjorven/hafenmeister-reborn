import { describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_BYTES,
  safeJsonParse,
  validateSaveEnvelope,
  wrapSaveEnvelope,
} from '../../src/persistence/schema';
import {
  EXPORT_PREFIX,
  exportSaveString,
  importSaveString,
} from '../../src/persistence/storage';
import { applyCommand, createInitialGameState, stepSimulation } from '../../src/sim/engine';

async function compressStringToHmr1(rawText: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawText);
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(bytes)).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < out.length; i += CHUNK_SIZE) {
    parts.push(String.fromCharCode(...out.subarray(i, i + CHUNK_SIZE)));
  }
  return `${EXPORT_PREFIX}${btoa(parts.join(''))}`;
}

describe('Persistence HMR1 gzip export/import and security guards', () => {
  it('roundtrips GameState through HMR1:g<base64> cleanly', async () => {
    const original = createInitialGameState(777, 'en');
    applyCommand(original, { type: 'UPGRADE_BUILDING', buildingId: 'b_1', mode: 'x1' });
    for (let i = 0; i < 45; i++) {
      stepSimulation(original, 1);
    }

    const exported = await exportSaveString(original);
    expect(exported.startsWith(EXPORT_PREFIX)).toBe(true);

    const imported = await importSaveString(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.state).toEqual(original);
    }
  });

  it('aborts streaming decompression on > 2 MB gzip bomb payloads', async () => {
    // 3 MB of highly compressible repeated text compresses down to ~4 KB
    const bombText = 'A'.repeat(MAX_IMPORT_BYTES + 1024 * 1024);
    const bombHmr1 = await compressStringToHmr1(bombText);

    // Confirm compressed payload is small (true gzip bomb!)
    expect(bombHmr1.length).toBeLessThan(20_000);

    const result = await importSaveString(bombHmr1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.toLowerCase()).toContain('2 mb');
    }
  });

  it('rejects prototype-pollution payloads in JSON and HMR1 imports', async () => {
    const poisonedJson = JSON.stringify({ format: 'hafenmeister-reborn' }).replace(
      '{',
      '{"__proto__":{"polluted":true},',
    );
    const parseRes = safeJsonParse(poisonedJson);
    expect(parseRes.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const poisonedEnvelope = await compressStringToHmr1(poisonedJson);
    const importRes = await importSaveString(poisonedEnvelope);
    expect(importRes.ok).toBe(false);

    // Also reject nested `constructor` key
    const nestedConstructor = '{"a":{"constructor":{"prototype":{"evil":1}}}}';
    expect(safeJsonParse(nestedConstructor).ok).toBe(false);
  });

  it('rejects invalid prefixes, malformed base64, NaN/Infinity, and out-of-bounds Zod values', async () => {
    expect((await importSaveString('LEGACY_V0:abc')).ok).toBe(false);
    expect((await importSaveString(`${EXPORT_PREFIX}!!!not-base64!!!`)).ok).toBe(false);

    const state = createInitialGameState(888);
    const env = wrapSaveEnvelope(state);
    expect(validateSaveEnvelope(env).ok).toBe(true);

    // Negative cash rejected
    const negCashEnv = structuredClone(env);
    negCashEnv.state.cash = -50;
    expect(validateSaveEnvelope(negCashEnv).ok).toBe(false);

    // NaN / Infinity rejected
    const nanEnv = structuredClone(env);
    nanEnv.state.cash = Number.POSITIVE_INFINITY;
    expect(validateSaveEnvelope(nanEnv).ok).toBe(false);

    // Out-of-bounds reputation rejected
    const badRepEnv = structuredClone(env);
    badRepEnv.state.ports.nordhafen.reputation = 9.9;
    expect(validateSaveEnvelope(badRepEnv).ok).toBe(false);

    // Wrong format rejected (no legacy save migration)
    const wrongFormat = { ...structuredClone(env), format: 'legacy-hafenmeister' };
    expect(validateSaveEnvelope(wrongFormat).ok).toBe(false);
  });
});
