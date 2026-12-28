import {
  getMilestoneMultiplier,
  getNextMilestoneLevel,
  MILESTONE_LEVELS,
  STAGE1_BUILDINGS,
  STAGE1_CONSTANTS,
  type BuildingDef,
} from '../data/buildings';
import { STAGE1_CONTRACT_TEMPLATES, STAGE1_MANAGERS, type ManagerDef } from '../data/entities';
import type {
  BuildingInstance,
  BuyMode,
  LedgerSnapshot,
  ManagerState,
  MarketIndexId,
  MarketMetric,
  OpExZone,
  PortRates,
  PortState,
  ShiftPolicy,
  ThroughputLink,
} from '../types/state';
import { MAX_SYNERGY_BONUS } from './gridGraph';

export const THROUGHPUT_LINKS: readonly ThroughputLink[] = [
  'approach',
  'quay',
  'yard',
  'hinterland',
];

export const MAX_BUILDING_LEVEL = 200;

/** Share of cargo revenue paid out as visible vessel settlement bursts on departure. */
export const VESSEL_CARGO_BURST_SHARE = 0.22;

/** Emergency Furlough hard cap: OpEx can never exceed 85% of gross revenue. */
export const EMERGENCY_FURLOUGH_RATIO = 0.85;

export interface ShiftPolicyModifier {
  capacityMult: number;
  opexMult: number;
  repDelta: number;
}

export const SHIFT_POLICY_MODIFIERS: Record<ShiftPolicy, ShiftPolicyModifier> = {
  standard: { capacityMult: 1.0, opexMult: 1.0, repDelta: 0.0 },
  night_watch: { capacityMult: 1.2, opexMult: 1.28, repDelta: -0.1 },
  eco_shift: { capacityMult: 0.88, opexMult: 0.78, repDelta: 0.2 },
};

/** Stage 1 coastal marina tariff realization factor against base commercial tariff (€12.5/TU). */
export const STAGE1_TARIFF_REALIZATION = 0.115;

const SERVICE_REVENUE_WEIGHTS: Record<string, number> = {
  harbormaster_office: 0.12,
  fuel_pontoon: 0.2,
  seaside_bistro: 0.24,
  chandlery_workshop: 0.26,
  marina_parking: 0.15,
};

const BASE_YARD_CAPACITY_UNITS = 40;

// Unit OpEx rates (EUR/min per billed TU across the 4 links)
const MAINT_RATE_PER_BILLED_TU = 0.078;
const STAFF_RATE_PER_BILLED_TU = 0.062;
const UTIL_RATE_PER_BILLED_TU = 0.033;

export interface UpgradeQuote {
  levelsToAdd: number;
  targetLevel: number;
  totalCost: number;
  crossesMilestone: boolean;
}

export interface PortEconomyResult {
  rates: PortRates;
  ledger: LedgerSnapshot;
  yardCapacityUnits: number;
}

/**
 * Build cost for placing a structure, scaling gently when building multiple
 * instances of the same `defId`.
 */
export function getBuildCost(def: BuildingDef, existingCount = 0): number {
  if (def.baseBuildCost <= 0) return 0;
  const count = Math.max(0, existingCount);
  if (count === 0) return def.baseBuildCost;
  return Math.round(def.baseBuildCost * Math.pow(1.3, count));
}

/**
 * Exact geometric-series upgrade quote supporting `x1`, `x10`, and `next`
 * (levels required to reach the next breakthrough milestone 10/25/50/75/100).
 */
export function getUpgradeQuote(building: BuildingInstance, mode: BuyMode): UpgradeQuote {
  const def = STAGE1_BUILDINGS[building.defId];
  const currentLevel = Math.max(1, Math.floor(building.level));

  if (!def || currentLevel >= MAX_BUILDING_LEVEL) {
    return {
      levelsToAdd: 0,
      targetLevel: currentLevel,
      totalCost: 0,
      crossesMilestone: false,
    };
  }

  let requestedLevels: number;
  if (mode === 'x1') {
    requestedLevels = 1;
  } else if (mode === 'x10') {
    requestedLevels = 10;
  } else {
    const nextMl = getNextMilestoneLevel(currentLevel);
    requestedLevels = Math.max(1, nextMl - currentLevel);
  }

  const levelsToAdd = Math.min(requestedLevels, MAX_BUILDING_LEVEL - currentLevel);
  const targetLevel = currentLevel + levelsToAdd;

  // Geometric series: baseUpgradeCost * r^(L-1) * (r^k - 1) / (r - 1)
  const r = def.costRatio;
  const firstLevelCost = def.baseUpgradeCost * Math.pow(r, currentLevel - 1);
  const rawTotal =
    Math.abs(r - 1) < 1e-6
      ? firstLevelCost * levelsToAdd
      : firstLevelCost * ((Math.pow(r, levelsToAdd) - 1) / (r - 1));

  const crossesMilestone = MILESTONE_LEVELS.some(
    (ml) => currentLevel < ml && targetLevel >= ml,
  );

  return {
    levelsToAdd,
    targetLevel,
    totalCost: Math.max(1, Math.round(rawTotal)),
    crossesMilestone,
  };
}

/**
 * Total cumulative upgrade cost spent reaching `level` from level 1.
 * Used to compute fair demolish refunds without enabling infinite-cash loops.
 */
export function getCumulativeUpgradeSpend(def: BuildingDef, level: number): number {
  const upgradesDone = Math.max(0, Math.floor(level) - 1);
  if (upgradesDone === 0) return 0;
  const r = def.costRatio;
  if (Math.abs(r - 1) < 1e-6) {
    return Math.round(def.baseUpgradeCost * upgradesDone);
  }
  return Math.round(def.baseUpgradeCost * ((Math.pow(r, upgradesDone) - 1) / (r - 1)));
}

/**
 * Upgrade cost for advancing a hired manager from `currentLevel` to `currentLevel + 1`.
 */
export function getManagerUpgradeCost(def: ManagerDef, currentLevel: number): number {
  const lvl = Math.max(1, Math.floor(currentLevel));
  return Math.round(def.upgradeBaseCost * Math.pow(def.upgradeCostRatio, lvl - 1));
}

/**
 * Computes effective capacity (TU/min) for a single building, incorporating:
 * level * milestoneMultiplier * (1 + synergyBonus) * haulEfficiency *
 * manager passive bonus * manager active skill boosts * shift policy.
 */
export function getEffectiveBuildingCapacity(
  building: BuildingInstance,
  managers: Record<string, ManagerState>,
  simClockSec: number,
  shiftPolicy: ShiftPolicy,
): number {
  if (!building.enabled) return 0;
  const def = STAGE1_BUILDINGS[building.defId];
  if (!def) return 0;

  const base = def.baseCapacity * building.level * getMilestoneMultiplier(building.level);
  const clampedSynergy = Math.min(MAX_SYNERGY_BONUS, Math.max(0, building.synergyBonus));
  const spatial = (1 + clampedSynergy) * Math.max(0.5, building.haulEfficiency);

  let managerPassiveBonus = 0;
  let managerActiveMult = 1.0;

  for (const mgr of Object.values(managers)) {
    if (!mgr.hired) continue;
    const mgrDef = STAGE1_MANAGERS[mgr.id];
    if (!mgrDef) continue;

    if (mgrDef.passiveLink === def.link) {
      managerPassiveBonus += mgrDef.passiveBonusBase + (mgr.level - 1) * mgrDef.passiveBonusPerLevel;
    }

    if (simClockSec < mgr.skillActiveUntilSec) {
      if (mgrDef.passiveLink === def.link) {
        managerActiveMult *= mgrDef.skillThroughputMult;
      } else {
        // Harbor-wide coordination aura so activating a specialist skill always moves T_eff
        managerActiveMult *= 1 + (mgrDef.skillThroughputMult - 1) * 0.35;
      }
    }
  }

  const shiftMult = SHIFT_POLICY_MODIFIERS[shiftPolicy].capacityMult;
  return base * spatial * (1 + managerPassiveBonus) * managerActiveMult * shiftMult;
}

/**
 * Three-Zone Capacity Billing for OpEx:
 * - Utilized (0..T_eff): 100% active billing
 * - Zone 1 Headroom (T_eff..1.38*T_eff): 20% standby
 * - Zone 2 Overbuilt (1.38..2.70*T_eff): 135% inefficiency penalty
 * - Zone 3 Mothball (>2.70*T_eff): 35% preservation rate
 */
export function computeBilledLinkCapacity(linkCap: number, tEff: number): number {
  if (linkCap <= 0) return 0;
  if (tEff <= 0) {
    return linkCap * 0.2;
  }

  const active = Math.min(linkCap, tEff);
  const zone1 = Math.max(0, Math.min(linkCap, 1.38 * tEff) - tEff);
  const zone2 = Math.max(0, Math.min(linkCap, 2.7 * tEff) - 1.38 * tEff);
  const zone3 = Math.max(0, linkCap - 2.7 * tEff);

  return active * 1.0 + zone1 * 0.2 + zone2 * 1.35 + zone3 * 0.35;
}

/** Computes total yard storage buffer capacity (units) from enabled buildings. */
export function computeYardCapacity(port: PortState): number {
  let cap = BASE_YARD_CAPACITY_UNITS;
  for (const building of Object.values(port.buildings)) {
    if (!building.enabled) continue;
    const def = STAGE1_BUILDINGS[building.defId];
    if (!def || def.yardStorageBonus <= 0) continue;
    cap += def.yardStorageBonus * (1 + 0.15 * (building.level - 1));
  }
  return Math.round(cap);
}

function classifyOpExZone(opexRatio: number, grossPerMin: number): OpExZone {
  if (grossPerMin <= 0) return 'critical';
  if (opexRatio < 0.42) return 'healthy';
  if (opexRatio < 0.62) return 'warning';
  return 'critical';
}

/**
 * Evaluates the complete Phase 3 mathematical economy model for a port:
 * - 4-link soft-buffer throughput bottleneck
 * - 6 transparent income lines
 * - 4 OpEx lines with Three-Zone billing + 85% Emergency Furlough cap
 */
export function computePortEconomy(
  port: PortState,
  markets: Record<MarketIndexId, MarketMetric>,
  managers: Record<string, ManagerState>,
  simClockSec: number,
): PortEconomyResult {
  const links: Record<ThroughputLink, number> = {
    approach: 0,
    quay: 0,
    yard: 0,
    hinterland: 0,
  };

  let activeBerthCount = 0;
  let serviceWeightSum = 0;

  for (const building of Object.values(port.buildings)) {
    if (!building.enabled) continue;
    const def = STAGE1_BUILDINGS[building.defId];
    if (!def) continue;

    const cap = getEffectiveBuildingCapacity(building, managers, simClockSec, port.shiftPolicy);
    links[def.link] += cap;

    if (def.zone === 'WATER_BERTH') {
      activeBerthCount += 1;
    }

    const svcWeight = SERVICE_REVENUE_WEIGHTS[def.id];
    if (svcWeight !== undefined) {
      serviceWeightSum += svcWeight * (1 + 0.05 * Math.min(20, building.level - 1));
    }
  }

  // 4-link soft-buffer bottleneck
  let bottleneckLink: ThroughputLink = 'approach';
  let lMin = links.approach;
  for (const link of THROUGHPUT_LINKS) {
    if (links[link] < lMin) {
      lMin = links[link];
      bottleneckLink = link;
    }
  }

  const product = links.approach * links.quay * links.yard * links.hinterland;
  const lGeo = product > 0 ? Math.pow(product, 0.25) : 0;

  let effectiveThroughput = 0;
  let balanceRatio = 0;

  if (lMin > 0 && lGeo > 0) {
    const bufferArg = (lGeo - lMin) / (0.45 * lMin);
    effectiveThroughput = lMin * (1 + 0.14 * Math.tanh(bufferArg));
    balanceRatio = Math.min(1, lMin / lGeo);
  }

  const utilization: Record<ThroughputLink, number> = {
    approach: links.approach > 0 ? Math.min(1, effectiveThroughput / links.approach) : 0,
    quay: links.quay > 0 ? Math.min(1, effectiveThroughput / links.quay) : 0,
    yard: links.yard > 0 ? Math.min(1, effectiveThroughput / links.yard) : 0,
    hinterland: links.hinterland > 0 ? Math.min(1, effectiveThroughput / links.hinterland) : 0,
  };

  const yardCapacityUnits = computeYardCapacity(port);
  const seafoodIdx = markets.seafood.current;
  const generalIdx = markets.general.current;
  const compositeMarket = 0.55 * seafoodIdx + 0.45 * generalIdx;
  const repMult = 1 + Math.max(0, port.reputation - 1.0) * 0.12;

  // 6 Transparent Income Lines (EUR/min)
  const cargoPerMin =
    effectiveThroughput *
    STAGE1_CONSTANTS.baseTariffEurPerTu *
    STAGE1_TARIFF_REALIZATION *
    compositeMarket *
    repMult;

  const berthActivityFactor = 0.7 + 0.3 * Math.min(2, activeBerthCount);
  const berthPerMin =
    activeBerthCount > 0 ? effectiveThroughput * 0.28 * repMult * berthActivityFactor : 0;

  const storageFill =
    yardCapacityUnits > 0 ? Math.min(1, Math.max(0, port.yardStoredUnits / yardCapacityUnits)) : 0;
  const storagePerMin = effectiveThroughput * 0.18 * (0.5 + 0.5 * storageFill) * seafoodIdx;

  const processingPerMin = port.processingUnlocked
    ? cargoPerMin * STAGE1_CONSTANTS.processingUplift * seafoodIdx
    : 0;

  const servicesPerMin =
    effectiveThroughput * Math.min(1.15, serviceWeightSum) * repMult * generalIdx;

  // Amortized active contract revenue estimate for transparent ledger reporting
  let contractsPerMin = 0;
  for (const contract of port.contracts) {
    if (contract.status !== 'active') continue;
    const tmpl = STAGE1_CONTRACT_TEMPLATES.find((t) => t.id === contract.templateId);
    const durationMin = Math.max(1, (tmpl?.durationSec ?? 300) / 60);
    contractsPerMin += (contract.rewardCash / durationMin) * 0.5;
  }

  const grossOperatingPerMin =
    cargoPerMin + berthPerMin + storagePerMin + processingPerMin + servicesPerMin;
  const grossPerMin = grossOperatingPerMin + contractsPerMin;

  // 4 OpEx Lines with Three-Zone Capacity Billing
  let billedTotal = 0;
  for (const link of THROUGHPUT_LINKS) {
    billedTotal += computeBilledLinkCapacity(links[link], effectiveThroughput);
  }

  const shiftOpexMult = SHIFT_POLICY_MODIFIERS[port.shiftPolicy].opexMult;

  let maintOpexPerMin = billedTotal * MAINT_RATE_PER_BILLED_TU;
  let staffOpexPerMin = billedTotal * STAFF_RATE_PER_BILLED_TU * shiftOpexMult;
  let utilOpexPerMin =
    billedTotal * UTIL_RATE_PER_BILLED_TU * shiftOpexMult +
    processingPerMin * STAGE1_CONSTANTS.processingEnergyRate;

  let managerOpexPerMin = 0;
  for (const mgr of Object.values(managers)) {
    if (!mgr.hired) continue;
    const mgrDef = STAGE1_MANAGERS[mgr.id];
    if (!mgrDef) continue;
    managerOpexPerMin +=
      grossOperatingPerMin * mgrDef.retainerFactor * (1 + 0.12 * (mgr.level - 1));
  }

  let rawOpexPerMin = maintOpexPerMin + staffOpexPerMin + managerOpexPerMin + utilOpexPerMin;
  let furloughActive = false;

  if (grossOperatingPerMin <= 0) {
    // Zero-throughput safe standby: Emergency Furlough prevents bankruptcy
    furloughActive = rawOpexPerMin > 0;
    maintOpexPerMin = 0;
    staffOpexPerMin = 0;
    managerOpexPerMin = 0;
    utilOpexPerMin = 0;
    rawOpexPerMin = 0;
  } else {
    const maxAllowedOpex = grossOperatingPerMin * EMERGENCY_FURLOUGH_RATIO;
    if (rawOpexPerMin > maxAllowedOpex) {
      furloughActive = true;
      const scale = maxAllowedOpex / rawOpexPerMin;
      maintOpexPerMin *= scale;
      staffOpexPerMin *= scale;
      managerOpexPerMin *= scale;
      utilOpexPerMin *= scale;
      rawOpexPerMin = maxAllowedOpex;
    }
  }

  const opexPerMin = rawOpexPerMin;
  const netPerMin = Math.max(0, grossPerMin - opexPerMin);
  const opexRatio =
    grossOperatingPerMin > 0
      ? Math.min(EMERGENCY_FURLOUGH_RATIO, opexPerMin / grossOperatingPerMin)
      : 0;
  const opexZone = classifyOpExZone(opexRatio, grossOperatingPerMin);

  return {
    rates: {
      links,
      effectiveThroughput,
      balanceRatio,
      bottleneckLink,
      utilization,
    },
    ledger: {
      grossPerMin,
      cargoPerMin,
      berthPerMin,
      storagePerMin,
      processingPerMin,
      servicesPerMin,
      contractsPerMin,
      opexPerMin,
      maintOpexPerMin,
      staffOpexPerMin,
      managerOpexPerMin,
      utilOpexPerMin,
      netPerMin,
      opexRatio,
      opexZone,
      furloughActive,
    },
    yardCapacityUnits,
  };
}

/**
 * Computes the equilibrium Port Reputation target (`1.0★..5.0★`) from link balance,
 * OpEx discipline, facility diversity, building progression, managers, and shift policy.
 */
export function computeTargetReputation(
  port: PortState,
  managers: Record<string, ManagerState>,
): number {
  const enabledBuildings = Object.values(port.buildings).filter((b) => b.enabled);
  const distinctDefs = new Set(enabledBuildings.map((b) => b.defId));
  const extraDistinctCount = Math.max(0, distinctDefs.size - 4);

  const avgLevel =
    enabledBuildings.length > 0
      ? enabledBuildings.reduce((acc, b) => acc + b.level, 0) / enabledBuildings.length
      : 1;

  const hiredManagers = Object.values(managers).filter((m) => m.hired).length;

  let rep = 1.0;
  rep += 0.35 * port.rates.balanceRatio;

  if (port.ledger.opexZone === 'healthy') {
    rep += 0.25;
  } else if (port.ledger.opexZone === 'warning') {
    rep += 0.08;
  } else {
    rep -= 0.1;
  }

  rep += Math.min(0.45, extraDistinctCount * 0.09);
  if (port.processingUnlocked) rep += 0.15;
  rep += Math.min(0.3, hiredManagers * 0.12);
  rep += 0.4 * Math.min(1, Math.max(0, (avgLevel - 1) / 14));
  rep += 0.25 * Math.min(1, port.totalVesselsServiced / 80);
  rep += SHIFT_POLICY_MODIFIERS[port.shiftPolicy].repDelta;

  return Math.max(1.0, Math.min(5.0, rep));
}

/**
 * Smooth exponential moving average update for Port Reputation.
 * Moves up promptly when harbor quality rises (`tau = 240s`), and decays gently
 * (`tau = 1800s`) so contract reputation rewards feel rewarding and lasting.
 */
export function stepReputationEma(
  currentRep: number,
  targetRep: number,
  dtSec: number,
): number {
  if (dtSec <= 0) return currentRep;
  const tau = targetRep >= currentRep ? 240 : 1800;
  const alpha = 1 - Math.exp(-dtSec / tau);
  const next = currentRep + (targetRep - currentRep) * alpha;
  return Math.max(1.0, Math.min(5.0, next));
}
