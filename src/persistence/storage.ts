import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { GameState, SaveEnvelope } from '../types/state';
import {
  MAX_IMPORT_BYTES,
  safeJsonParse,
  validateSaveEnvelope,
  wrapSaveEnvelope,
} from './schema';

const DB_NAME = 'hafenmeister-reborn-db';
const DB_VERSION = 1;
const PRIMARY_KEY = 'primary';
const BACKUP_SLOTS = 3;
const BACKUP_META_KEY = 'meta';
const LOCAL_STORAGE_PRIMARY_KEY = 'hafenmeister_reborn_save_v1';
const LOCAL_STORAGE_BACKUP_PREFIX = 'hafenmeister_reborn_backup_v1_';
const BROADCAST_CHANNEL_NAME = 'hafenmeister-reborn-sync';
export const EXPORT_PREFIX = 'HMR1:g';

// Compressed base64 hard cap before even decoding (3 MB base64)
const MAX_COMPRESSED_BASE64_LENGTH = 3 * 1024 * 1024;

interface BackupMeta {
  nextSlot: number;
}

interface QuarantineRecord {
  quarantinedAtIso: string;
  reason: string;
  rawPayload: unknown;
}

interface HafenmeisterDB extends DBSchema {
  saves: {
    key: string;
    value: SaveEnvelope;
  };
  backups: {
    key: string;
    value: SaveEnvelope | BackupMeta;
  };
  quarantine: {
    key: string;
    value: QuarantineRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<HafenmeisterDB>> | null = null;
const tabId = `tab_${Math.floor(Date.now()).toString(36)}_${Math.floor(
  (typeof performance !== 'undefined' ? performance.now() : 0) * 1000,
).toString(36)}`;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

async function getDb(): Promise<IDBPDatabase<HafenmeisterDB> | null> {
  if (!hasIndexedDb()) return null;
  if (!dbPromise) {
    dbPromise = openDB<HafenmeisterDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('saves')) {
          db.createObjectStore('saves');
        }
        if (!db.objectStoreNames.contains('backups')) {
          db.createObjectStore('backups');
        }
        if (!db.objectStoreNames.contains('quarantine')) {
          db.createObjectStore('quarantine');
        }
      },
    });
  }
  try {
    return await dbPromise;
  } catch {
    dbPromise = null;
    return null;
  }
}

function broadcastSaveUpdated(savedAtIso: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.postMessage({ type: 'SAVE_UPDATED', tabId, savedAtIso });
    channel.close();
  } catch {
    // Ignore broadcast failures in restricted contexts
  }
}

/**
 * Subscribes to cross-tab save notifications via `BroadcastChannel`.
 * Returns an unsubscribe cleanup callback.
 */
export function subscribeTabSync(onExternalSave: (savedAtIso: string) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    const handler = (event: MessageEvent<unknown>) => {
      const data = event.data as { type?: string; tabId?: string; savedAtIso?: string } | null;
      if (
        data &&
        data.type === 'SAVE_UPDATED' &&
        data.tabId !== tabId &&
        typeof data.savedAtIso === 'string'
      ) {
        onExternalSave(data.savedAtIso);
      }
    };
    channel.addEventListener('message', handler);
    return () => {
      channel.removeEventListener('message', handler);
      channel.close();
    };
  } catch {
    return () => {};
  }
}

function writeLocalStorageSave(envelope: SaveEnvelope): void {
  if (!hasLocalStorage()) return;
  try {
    const serialized = JSON.stringify(envelope);
    localStorage.setItem(LOCAL_STORAGE_PRIMARY_KEY, serialized);
    const metaRaw = localStorage.getItem(`${LOCAL_STORAGE_BACKUP_PREFIX}meta`);
    const nextSlot = metaRaw ? (Number.parseInt(metaRaw, 10) || 0) % BACKUP_SLOTS : 0;
    localStorage.setItem(`${LOCAL_STORAGE_BACKUP_PREFIX}${nextSlot}`, serialized);
    localStorage.setItem(`${LOCAL_STORAGE_BACKUP_PREFIX}meta`, String((nextSlot + 1) % BACKUP_SLOTS));
  } catch {
    // Storage quota exceeded or restricted mode
  }
}

function readLocalStorageSave(): GameState | null {
  if (!hasLocalStorage()) return null;

  const tryParseKey = (key: string): SaveEnvelope | null => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = safeJsonParse(raw);
      if (!parsed.ok) return null;
      const validated = validateSaveEnvelope(parsed.value);
      return validated.ok ? validated.data : null;
    } catch {
      return null;
    }
  };

  const primary = tryParseKey(LOCAL_STORAGE_PRIMARY_KEY);
  if (primary) return primary.state;

  // Fallback to newest valid localStorage backup slot
  const backups: SaveEnvelope[] = [];
  for (let i = 0; i < BACKUP_SLOTS; i++) {
    const candidate = tryParseKey(`${LOCAL_STORAGE_BACKUP_PREFIX}${i}`);
    if (candidate) backups.push(candidate);
  }
  backups.sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
  return backups[0]?.state ?? null;
}

/**
 * Persists `GameState` to IndexedDB (`saves` + 3-slot `backups` ring buffer)
 * with transparent `localStorage` fallback and cross-tab `BroadcastChannel` sync.
 */
export async function saveGame(state: GameState): Promise<void> {
  const nowUtcMs = Date.now();
  const stampedState: GameState = {
    ...state,
    telemetry: {
      ...state.telemetry,
      lastSavedUtcMs: nowUtcMs,
      highWaterUtcMs: Math.max(state.telemetry.highWaterUtcMs, nowUtcMs),
    },
  };
  const envelope = wrapSaveEnvelope(stampedState, new Date(nowUtcMs).toISOString());

  const db = await getDb();
  if (db) {
    try {
      const tx = db.transaction(['saves', 'backups'], 'readwrite');
      await tx.objectStore('saves').put(envelope, PRIMARY_KEY);

      const meta = (await tx.objectStore('backups').get(BACKUP_META_KEY)) as
        | BackupMeta
        | undefined;
      const slotIndex = (meta?.nextSlot ?? 0) % BACKUP_SLOTS;
      await tx.objectStore('backups').put(envelope, `backup_${slotIndex}`);
      await tx
        .objectStore('backups')
        .put({ nextSlot: (slotIndex + 1) % BACKUP_SLOTS }, BACKUP_META_KEY);

      await tx.done;
      broadcastSaveUpdated(envelope.savedAtIso);
      return;
    } catch {
      // Fall through to localStorage fallback
    }
  }

  writeLocalStorageSave(envelope);
  broadcastSaveUpdated(envelope.savedAtIso);
}

/**
 * Loads the validated primary save from IndexedDB (quarantining corrupt payloads and
 * falling back to the 3-slot backup ring buffer) or `localStorage`.
 * Strictly zero legacy save migration: returns `null` for a 100% fresh start.
 */
export async function loadGame(): Promise<GameState | null> {
  const db = await getDb();
  if (db) {
    try {
      const rawPrimary: unknown = await db.get('saves', PRIMARY_KEY);
      if (rawPrimary !== undefined) {
        const validated = validateSaveEnvelope(rawPrimary);
        if (validated.ok) {
          return validated.data.state;
        }
        // Quarantine corrupted primary payload
        await db.put(
          'quarantine',
          {
            quarantinedAtIso: new Date().toISOString(),
            reason: validated.error,
            rawPayload: rawPrimary,
          },
          `q_${Date.now()}`,
        );
      }

      // Attempt recovery from the 3-slot backups ring buffer (newest valid first)
      const validBackups: SaveEnvelope[] = [];
      for (let i = 0; i < BACKUP_SLOTS; i++) {
        const candidate: unknown = await db.get('backups', `backup_${i}`);
        if (candidate === undefined) continue;
        const validated = validateSaveEnvelope(candidate);
        if (validated.ok) {
          validBackups.push(validated.data);
        }
      }
      if (validBackups.length > 0) {
        validBackups.sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
        const newest = validBackups[0]!;
        await db.put('saves', newest, PRIMARY_KEY);
        return newest.state;
      }

      return null;
    } catch {
      // Fall through to localStorage fallback
    }
  }

  return readLocalStorageSave();
}

/** Clears primary & backup save records (used on explicit New Game reset). */
export async function clearSavedGame(): Promise<void> {
  const db = await getDb();
  if (db) {
    try {
      const tx = db.transaction(['saves', 'backups'], 'readwrite');
      await tx.objectStore('saves').clear();
      await tx.objectStore('backups').clear();
      await tx.done;
    } catch {
      // Ignore IDB clear failure
    }
  }

  if (hasLocalStorage()) {
    try {
      localStorage.removeItem(LOCAL_STORAGE_PRIMARY_KEY);
      localStorage.removeItem(`${LOCAL_STORAGE_BACKUP_PREFIX}meta`);
      for (let i = 0; i < BACKUP_SLOTS; i++) {
        localStorage.removeItem(`${LOCAL_STORAGE_BACKUP_PREFIX}${i}`);
      }
    } catch {
      // Ignore localStorage failure
    }
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function gzipCompressBytes(plainBytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(plainBytes)).then(() => writer.close());

  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }

  await writePromise;

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Streaming chunk-counted gzip decompression with hard abort above `maxBytes`
 * (2 MB default) to defend against gzip bombs.
 */
export async function gzipDecompressBounded(
  compressedBytes: Uint8Array,
  maxBytes = MAX_IMPORT_BYTES,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: string }> {
  const ds = new DecompressionStream('gzip');
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(new Uint8Array(compressedBytes));
      controller.close();
    },
  });

  const decompressedStream = source.pipeThrough(ds);
  const reader = decompressedStream.getReader();

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Exceeded max decompressed payload size');
        return {
          ok: false,
          error: `Decompressed save exceeds ${Math.round(maxBytes / (1024 * 1024))} MB safety limit`,
        };
      }
      chunks.push(value);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Decompression error';
    return { ok: false, error: `Corrupt gzip stream: ${msg}` };
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: output };
}

/**
 * Exports a `GameState` to a portable `HMR1:g<base64>` gzip-compressed save string.
 */
export async function exportSaveString(state: GameState): Promise<string> {
  const envelope = wrapSaveEnvelope(state);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(envelope));
  const compressed = await gzipCompressBytes(jsonBytes);
  return `${EXPORT_PREFIX}${bytesToBase64(compressed)}`;
}

/**
 * Imports and strictly validates a `HMR1:g<base64>` save string with:
 * - Prefix & size check
 * - Streaming 2 MB gzip-bomb abort
 * - Prototype-pollution-safe JSON parsing
 * - Strict Zod schema validation
 */
export async function importSaveString(
  encoded: string,
): Promise<{ ok: true; state: GameState } | { ok: false; error: string }> {
  const trimmed = encoded.trim();
  if (!trimmed.startsWith(EXPORT_PREFIX)) {
    return {
      ok: false,
      error: `Invalid save prefix: expected "${EXPORT_PREFIX}"`,
    };
  }

  const base64Payload = trimmed.slice(EXPORT_PREFIX.length);
  if (base64Payload.length === 0) {
    return { ok: false, error: 'Empty save payload' };
  }
  if (base64Payload.length > MAX_COMPRESSED_BASE64_LENGTH) {
    return { ok: false, error: 'Compressed save string exceeds maximum allowed length' };
  }

  let compressedBytes: Uint8Array;
  try {
    compressedBytes = base64ToBytes(base64Payload);
  } catch {
    return { ok: false, error: 'Invalid base64 encoding in save string' };
  }

  const decompressed = await gzipDecompressBounded(compressedBytes, MAX_IMPORT_BYTES);
  if (!decompressed.ok) {
    return decompressed;
  }

  const jsonText = new TextDecoder().decode(decompressed.bytes);
  const parsed = safeJsonParse(jsonText);
  if (!parsed.ok) {
    return parsed;
  }

  const validated = validateSaveEnvelope(parsed.value);
  if (!validated.ok) {
    return validated;
  }

  return { ok: true, state: validated.data.state };
}
