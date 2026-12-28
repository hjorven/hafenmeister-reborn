import { z } from 'zod';
import { CURRENT_SCHEMA_VERSION } from '../sim/engine';
import type { GameState, SaveEnvelope } from '../types/state';

export const SAVE_FORMAT = 'hafenmeister-reborn' as const;
export const ENVELOPE_VERSION = 1;
export const APP_VERSION = '0.1.0';
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB hard decompressed limit

export const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * JSON.parse reviver that strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function safeReviver(key: string, value: unknown): unknown {
  if (FORBIDDEN_PROTO_KEYS.has(key)) {
    return undefined;
  }
  return value;
}

/**
 * Parses a JSON string while strictly rejecting any prototype-pollution keys.
 */
export function safeJsonParse(
  rawJson: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  let detectedPollution = false;

  try {
    const parsed: unknown = JSON.parse(rawJson, (key, value) => {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        detectedPollution = true;
        return undefined;
      }
      return safeReviver(key, value);
    });

    if (detectedPollution) {
      return { ok: false, error: 'Rejected unsafe prototype-pollution key in JSON payload' };
    }

    return { ok: true, value: parsed };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON';
    return { ok: false, error: `Failed to parse JSON: ${message}` };
  }
}

function finiteNumber(min?: number, max?: number): z.ZodType<number> {
  let schema: z.ZodNumber = z.number().finite();
  if (min !== undefined) schema = schema.min(min);
  if (max !== undefined) schema = schema.max(max);
  return schema;
}

const throughputLinkSchema = z.enum(['approach', 'quay', 'yard', 'hinterland']);
const vesselClassSchema = z.enum(['sailboat', 'motor_yacht', 'fishing_cutter']);
const vesselPhaseSchema = z.enum([
  'approaching',
  'anchored',
  'berthing',
  'working',
  'departing',
]);
const opexZoneSchema = z.enum(['healthy', 'warning', 'critical']);
const shiftPolicySchema = z.enum(['standard', 'night_watch', 'eco_shift']);
const portIdSchema = z.enum(['nordhafen', 'fjordvik', 'solviento', 'deltastadt', 'borealis']);
const stageIdSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);

const buildingInstanceSchema = z.object({
  id: z.string().min(1).max(64),
  defId: z.string().min(1).max(64),
  slotId: z.string().min(1).max(64),
  level: finiteNumber(1, 500),
  enabled: z.boolean(),
  synergyBonus: finiteNumber(0, 1),
  synergyPartners: z.array(z.string().max(64)).max(16),
  haulEfficiency: finiteNumber(0.5, 2.0),
});

const vesselEntitySchema = z.object({
  id: z.string().min(1).max(64),
  classId: vesselClassSchema,
  name: z.string().min(1).max(64),
  colorIndex: finiteNumber(0, 32),
  phase: vesselPhaseSchema,
  phaseStartedAtSec: finiteNumber(-1e9, 1e12),
  phaseDurationSec: finiteNumber(0.1, 1e6),
  laneIndex: finiteNumber(0, 16),
  berthSlotId: z.string().max(64).nullable(),
  cargoUnits: finiteNumber(0, 1e6),
  payoutEstimate: finiteNumber(0, 1e12),
  priority: z.boolean(),
});

const contractStateSchema = z.object({
  id: z.string().min(1).max(64),
  templateId: z.string().min(1).max(64),
  titleKey: z.string().min(1).max(128),
  targetUnits: finiteNumber(1, 1e9),
  deliveredUnits: finiteNumber(0, 1e9),
  rewardCash: finiteNumber(0, 1e12),
  rewardRep: finiteNumber(0, 5),
  expiresAtSec: finiteNumber(-1e9, 1e12),
  acceptedAtSec: finiteNumber(-1e9, 1e12).nullable(),
  status: z.enum(['offered', 'active', 'completed', 'expired']),
});

const managerStateSchema = z.object({
  id: z.string().min(1).max(64),
  hired: z.boolean(),
  level: finiteNumber(1, 200),
  assignedSlotId: z.string().max(64).nullable(),
  skillActiveUntilSec: finiteNumber(0, 1e12),
  skillCooldownUntilSec: finiteNumber(0, 1e12),
});

const marketMetricSchema = z.object({
  current: finiteNumber(0.5, 2.5),
  trend: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  history: z.array(finiteNumber(0.5, 2.5)).max(64),
});

const ledgerSnapshotSchema = z.object({
  grossPerMin: finiteNumber(0, 1e12),
  cargoPerMin: finiteNumber(0, 1e12),
  berthPerMin: finiteNumber(0, 1e12),
  storagePerMin: finiteNumber(0, 1e12),
  processingPerMin: finiteNumber(0, 1e12),
  servicesPerMin: finiteNumber(0, 1e12),
  contractsPerMin: finiteNumber(0, 1e12),
  opexPerMin: finiteNumber(0, 1e12),
  maintOpexPerMin: finiteNumber(0, 1e12),
  staffOpexPerMin: finiteNumber(0, 1e12),
  managerOpexPerMin: finiteNumber(0, 1e12),
  utilOpexPerMin: finiteNumber(0, 1e12),
  netPerMin: finiteNumber(0, 1e12),
  opexRatio: finiteNumber(0, 1),
  opexZone: opexZoneSchema,
  furloughActive: z.boolean(),
});

const linkRecordSchema = z.object({
  approach: finiteNumber(0, 1e12),
  quay: finiteNumber(0, 1e12),
  yard: finiteNumber(0, 1e12),
  hinterland: finiteNumber(0, 1e12),
});

const portRatesSchema = z.object({
  links: linkRecordSchema,
  effectiveThroughput: finiteNumber(0, 1e12),
  balanceRatio: finiteNumber(0, 1),
  bottleneckLink: throughputLinkSchema,
  utilization: z.object({
    approach: finiteNumber(0, 1),
    quay: finiteNumber(0, 1),
    yard: finiteNumber(0, 1),
    hinterland: finiteNumber(0, 1),
  }),
});

const portStateSchema = z.object({
  id: portIdSchema,
  stage: stageIdSchema,
  shiftPolicy: shiftPolicySchema,
  reputation: finiteNumber(1.0, 5.0),
  buildings: z.record(z.string().max(64), buildingInstanceSchema),
  nextBuildingSeq: finiteNumber(1, 1e9),
  vessels: z.record(z.string().max(64), vesselEntitySchema),
  nextVesselSeq: finiteNumber(1, 1e9),
  yardStoredUnits: finiteNumber(0, 1e9),
  yardCapacityUnits: finiteNumber(0, 1e9),
  totalVesselsServiced: finiteNumber(0, 1e12),
  totalUnitsHandled: finiteNumber(0, 1e12),
  rates: portRatesSchema,
  ledger: ledgerSnapshotSchema,
  revenueHistory: z.array(finiteNumber(0, 1e12)).max(64),
  opexHistory: z.array(finiteNumber(0, 1e12)).max(64),
  contracts: z.array(contractStateSchema).max(32),
  nextContractSeq: finiteNumber(1, 1e9),
  processingUnlocked: z.boolean(),
  lastBridgeGrantSec: finiteNumber(-1e9, 1e12),
  stage2ReadyNotified: z.boolean(),
});

const onboardingStateSchema = z.object({
  step: z.union([
    z.literal(0),
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  dockedFirstPriority: z.boolean(),
  upgradedFirstBuilding: z.boolean(),
  builtSecondBuilding: z.boolean(),
  hiredFirstManager: z.boolean(),
});

const userSettingsSchema = z.object({
  locale: z.enum(['de', 'en']),
  theme: z.enum(['auto', 'daylight', 'night']),
  quality: z.enum(['auto', 'eco', 'balanced', 'ultra']),
  reducedMotion: z.boolean(),
  colorblindMode: z.enum(['standard', 'high_contrast']),
  soundEnabled: z.boolean(),
  ambientVolume: finiteNumber(0, 1),
  sfxVolume: finiteNumber(0, 1),
});

export const gameStateSchema: z.ZodType<GameState> = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  seed: finiteNumber(0, 0xffffffff),
  rngState: finiteNumber(0, 0xffffffff),
  simClockSec: finiteNumber(0, 1e12),
  dayTimeSec: finiteNumber(0, 720),
  speed: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]),
  cash: finiteNumber(0, 1e15),
  lifetimeRevenue: finiteNumber(0, 1e15),
  charterShares: finiteNumber(0, 1e12),
  activePortId: portIdSchema,
  ports: z.object({
    nordhafen: portStateSchema,
  }),
  markets: z.object({
    seafood: marketMetricSchema,
    general: marketMetricSchema,
  }),
  managers: z.record(z.string().max(64), managerStateSchema),
  onboarding: onboardingStateSchema,
  settings: userSettingsSchema,
  telemetry: z.object({
    lastSavedUtcMs: finiteNumber(0, 1e15),
    highWaterUtcMs: finiteNumber(0, 1e15),
    totalPlayTimeSec: finiteNumber(0, 1e12),
  }),
});

export const saveEnvelopeSchema: z.ZodType<SaveEnvelope> = z.object({
  format: z.literal(SAVE_FORMAT),
  envelopeVersion: z.literal(ENVELOPE_VERSION),
  savedAtIso: z.string().min(10).max(64),
  appVersion: z.string().min(1).max(32),
  state: gameStateSchema,
});

/** Validates an unknown payload against the strict `SaveEnvelope` Zod schema. */
export function validateSaveEnvelope(
  input: unknown,
): { ok: true; data: SaveEnvelope } | { ok: false; error: string } {
  const result = saveEnvelopeSchema.safeParse(input);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const path = firstIssue ? firstIssue.path.join('.') : '';
    const msg = firstIssue ? firstIssue.message : 'Schema validation failed';
    return {
      ok: false,
      error: path ? `Invalid save field "${path}": ${msg}` : `Invalid save: ${msg}`,
    };
  }
  return { ok: true, data: result.data };
}

/** Wraps a `GameState` into a versioned `SaveEnvelope`. */
export function wrapSaveEnvelope(state: GameState, nowIso?: string): SaveEnvelope {
  return {
    format: SAVE_FORMAT,
    envelopeVersion: ENVELOPE_VERSION,
    savedAtIso: nowIso ?? new Date().toISOString(),
    appVersion: APP_VERSION,
    state,
  };
}
