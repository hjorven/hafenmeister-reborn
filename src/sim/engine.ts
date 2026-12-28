import { STAGE1_BUILDINGS, STAGE1_CONSTANTS } from '../data/buildings';
import {
  STAGE1_CONTRACT_TEMPLATES,
  STAGE1_MANAGER_LIST,
  STAGE1_MANAGERS,
} from '../data/entities';
import { NORDHAFEN_SLOT_MAP } from '../data/nordhafen';
import type { CommandResult, SimCommand, SimEvent } from '../types/commands';
import type {
  BuildingInstance,
  ContractState,
  GameState,
  Locale,
  ManagerState,
  PortState,
} from '../types/state';
import {
  computePortEconomy,
  computeTargetReputation,
  getBuildCost,
  getCumulativeUpgradeSpend,
  getManagerUpgradeCost,
  getUpgradeQuote,
  stepReputationEma,
  VESSEL_CARGO_BURST_SHARE,
} from './economy';
import { isSlotOccupied, recomputeGridBonuses } from './gridGraph';
import { createInitialMarkets, updateMarkets } from './markets';
import { normalizeSeed, pick } from './prng';
import {
  createInitialVessels,
  prioritizeVessel,
  releaseVesselsAtSlot,
  stepVessels,
} from './vessels';

export const CURRENT_SCHEMA_VERSION = 1;
const DIURNAL_CYCLE_SEC = 720;
const HISTORY_INTERVAL_SEC = 30;
const HISTORY_MAX_SAMPLES = 24;
const MAX_OFFERED_AND_ACTIVE_CONTRACTS = 2;
const MAX_ACTIVE_CONTRACTS = 1;
const CONTRACT_OFFER_TTL_SEC = 600;
const CONTRACT_DISPATCH_INTERVAL_SEC = 480;
const BRIDGE_GRANT_THRESHOLD_CASH = 500;
const TUTORIAL_GRANT_PRIORITY_EUR = 150;
const TUTORIAL_GRANT_UPGRADE_EUR = 350;
const TUTORIAL_GRANT_BUILD_EUR = 250;

function createBuilding(
  port: PortState,
  defId: string,
  slotId: string,
  level = 1,
): BuildingInstance {
  const id = `b_${port.nextBuildingSeq}`;
  port.nextBuildingSeq += 1;
  const slot = NORDHAFEN_SLOT_MAP[slotId];
  const instance: BuildingInstance = {
    id,
    defId,
    slotId,
    level,
    enabled: true,
    synergyBonus: 0,
    synergyPartners: [],
    haulEfficiency: slot ? slot.haulEfficiency : 1.0,
  };
  port.buildings[id] = instance;
  return instance;
}

function createContractFromTemplate(
  port: PortState,
  templateId: string,
  simClockSec: number,
): ContractState | null {
  const tmpl = STAGE1_CONTRACT_TEMPLATES.find((t) => t.id === templateId);
  if (!tmpl) return null;

  const id = `c_${port.nextContractSeq}`;
  port.nextContractSeq += 1;

  return {
    id,
    templateId: tmpl.id,
    titleKey: tmpl.titleKey,
    targetUnits: tmpl.targetUnits,
    deliveredUnits: 0,
    rewardCash: tmpl.rewardCash,
    rewardRep: tmpl.rewardRep,
    expiresAtSec: simClockSec + CONTRACT_OFFER_TTL_SEC,
    acceptedAtSec: null,
    status: 'offered',
  };
}

function refreshPortEconomy(state: GameState): void {
  const port = state.ports.nordhafen;
  const result = computePortEconomy(port, state.markets, state.managers, state.simClockSec);
  port.rates = result.rates;
  port.ledger = result.ledger;
  port.yardCapacityUnits = result.yardCapacityUnits;
  if (port.yardStoredUnits > port.yardCapacityUnits) {
    port.yardStoredUnits = port.yardCapacityUnits;
  }
}

function syncOnboardingStep(state: GameState): void {
  const ob = state.onboarding;
  if (ob.step === 5) return;

  const doneCount =
    (ob.dockedFirstPriority ? 1 : 0) +
    (ob.upgradedFirstBuilding ? 1 : 0) +
    (ob.builtSecondBuilding ? 1 : 0) +
    (ob.hiredFirstManager ? 1 : 0);

  if (doneCount >= 4) {
    ob.step = 5;
  } else {
    ob.step = doneCount as 0 | 1 | 2 | 3 | 4;
  }
}

function checkStage2Readiness(state: GameState, events: SimEvent[]): void {
  const port = state.ports.nordhafen;
  if (
    !port.stage2ReadyNotified &&
    state.cash >= STAGE1_CONSTANTS.stage2CharterCash &&
    port.reputation >= STAGE1_CONSTANTS.stage2CharterRep
  ) {
    port.stage2ReadyNotified = true;
    events.push({ type: 'STAGE2_READY' });
  }
}

/**
 * Creates a clean, deterministic Stage 1 (Nordhafen Coastal Marina) initial game state:
 * - 4 starter buildings placed with spatial synergies active
 * - €550 starting cash, 1.2★ reputation
 * - 2 active vessels already working/approaching on frame 1
 * - 2 offered coastal contracts ready in the Logistics board
 */
export function createInitialGameState(seed = 1337, locale: Locale = 'de'): GameState {
  const normalizedSeed = normalizeSeed(seed);
  const markets = createInitialMarkets(0);

  const managers: Record<string, ManagerState> = {};
  for (const def of STAGE1_MANAGER_LIST) {
    managers[def.id] = {
      id: def.id,
      hired: false,
      level: 1,
      assignedSlotId: null,
      skillActiveUntilSec: 0,
      skillCooldownUntilSec: 0,
    };
  }

  const port: PortState = {
    id: 'nordhafen',
    stage: 1,
    shiftPolicy: 'standard',
    reputation: 1.2,
    buildings: {},
    nextBuildingSeq: 1,
    vessels: {},
    nextVesselSeq: 1,
    yardStoredUnits: 32,
    yardCapacityUnits: 75,
    totalVesselsServiced: 0,
    totalUnitsHandled: 0,
    rates: {
      links: { approach: 0, quay: 0, yard: 0, hinterland: 0 },
      effectiveThroughput: 0,
      balanceRatio: 1,
      bottleneckLink: 'approach',
      utilization: { approach: 0, quay: 0, yard: 0, hinterland: 0 },
    },
    ledger: {
      grossPerMin: 0,
      cargoPerMin: 0,
      berthPerMin: 0,
      storagePerMin: 0,
      processingPerMin: 0,
      servicesPerMin: 0,
      contractsPerMin: 0,
      opexPerMin: 0,
      maintOpexPerMin: 0,
      staffOpexPerMin: 0,
      managerOpexPerMin: 0,
      utilOpexPerMin: 0,
      netPerMin: 0,
      opexRatio: 0,
      opexZone: 'healthy',
      furloughActive: false,
    },
    revenueHistory: [],
    opexHistory: [],
    contracts: [],
    nextContractSeq: 1,
    processingUnlocked: false,
    lastBridgeGrantSec: -STAGE1_CONSTANTS.bridgeGrantCooldownSec,
    stage2ReadyNotified: false,
  };

  // Place the 4 required starter structures
  createBuilding(port, 'marina_beacons', 'basin_approach', 1);
  createBuilding(port, 'timber_pier', 'berth_1', 1);
  createBuilding(port, 'seafood_shed', 'yard_seafood', 1);
  createBuilding(port, 'coastal_gate', 'corridor_gate', 1);

  recomputeGridBonuses(port);

  const state: GameState = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    seed: normalizedSeed,
    rngState: normalizedSeed,
    simClockSec: 0,
    dayTimeSec: 180,
    speed: 1,
    cash: STAGE1_CONSTANTS.startingCash,
    lifetimeRevenue: 0,
    charterShares: 0,
    activePortId: 'nordhafen',
    ports: { nordhafen: port },
    markets,
    managers,
    onboarding: {
      step: 0,
      dockedFirstPriority: false,
      upgradedFirstBuilding: false,
      builtSecondBuilding: false,
      hiredFirstManager: false,
    },
    settings: {
      locale,
      theme: 'auto',
      quality: 'auto',
      reducedMotion: false,
      colorblindMode: 'standard',
      soundEnabled: true,
      ambientVolume: 0.45,
      sfxVolume: 0.7,
    },
    telemetry: {
      lastSavedUtcMs: 0,
      highWaterUtcMs: 0,
      totalPlayTimeSec: 0,
    },
  };

  refreshPortEconomy(state);
  port.revenueHistory = [Math.round(port.ledger.netPerMin * 100) / 100];
  port.opexHistory = [Math.round(port.ledger.opexPerMin * 100) / 100];

  // Seed initial offered contracts
  const firstOffer = createContractFromTemplate(port, 'fresh_catch_rush', 0);
  const secondOffer = createContractFromTemplate(port, 'weekend_regatta', 0);
  if (firstOffer) port.contracts.push(firstOffer);
  if (secondOffer) port.contracts.push(secondOffer);

  // Seed 2 initial vessels so the 3D harbor is alive on frame 1
  createInitialVessels(state);

  return state;
}

function stepContracts(
  state: GameState,
  deliveredCargoUnits: number,
  events: SimEvent[],
): void {
  const port = state.ports.nordhafen;
  const now = state.simClockSec;

  for (const contract of port.contracts) {
    if (contract.status === 'active') {
      if (deliveredCargoUnits > 0) {
        contract.deliveredUnits += deliveredCargoUnits;
      }
      if (contract.deliveredUnits >= contract.targetUnits) {
        contract.status = 'completed';
        state.cash += contract.rewardCash;
        state.lifetimeRevenue += contract.rewardCash;
        port.reputation = Math.min(5.0, port.reputation + contract.rewardRep);
        events.push({
          type: 'CONTRACT_COMPLETED',
          contractId: contract.id,
          rewardCash: contract.rewardCash,
          rewardRep: contract.rewardRep,
        });
      } else if (now >= contract.expiresAtSec) {
        contract.status = 'expired';
      }
    } else if (contract.status === 'offered') {
      if (now >= contract.expiresAtSec) {
        contract.status = 'expired';
      }
    }
  }

  // Prune old completed/expired contracts, keeping only live offered/active ones
  port.contracts = port.contracts.filter(
    (c) => c.status === 'offered' || c.status === 'active',
  );

  // Replenish offered contracts on a steady 10-minute coastal dispatch cadence
  const shouldDispatch =
    port.contracts.length < MAX_OFFERED_AND_ACTIVE_CONTRACTS &&
    Math.floor(now / CONTRACT_DISPATCH_INTERVAL_SEC) >
      Math.floor(Math.max(0, now - 1) / CONTRACT_DISPATCH_INTERVAL_SEC);

  if (shouldDispatch) {
    const existingTemplateIds = new Set(port.contracts.map((c) => c.templateId));
    const candidates = STAGE1_CONTRACT_TEMPLATES.filter(
      (t) => !existingTemplateIds.has(t.id),
    );
    const pool = candidates.length > 0 ? candidates : STAGE1_CONTRACT_TEMPLATES;
    const chosen = pick(state, pool);
    const created = createContractFromTemplate(port, chosen.id, now);
    if (created) {
      port.contracts.push(created);
    }
  }
}

/**
 * Advances the headless simulation deterministically by `dtSec` seconds (typically 1.0 s).
 */
export function stepSimulation(state: GameState, dtSec: number): SimEvent[] {
  if (!Number.isFinite(dtSec) || dtSec <= 0) return [];

  const events: SimEvent[] = [];
  const port = state.ports.nordhafen;
  const prevClock = state.simClockSec;

  state.simClockSec = prevClock + dtSec;
  state.dayTimeSec = (state.dayTimeSec + dtSec) % DIURNAL_CYCLE_SEC;
  state.telemetry.totalPlayTimeSec += dtSec;

  // 1. Update deterministic market waves & 60s history
  updateMarkets(state, prevClock);

  // 2. Recompute 4-link throughput & 6-income / 4-OpEx ledger
  refreshPortEconomy(state);

  // 3. Continuous operating cash accrual (vessel burst share is paid on departure)
  const grossOperating = Math.max(0, port.ledger.grossPerMin - port.ledger.contractsPerMin);
  if (grossOperating > 0) {
    const grossContinuous = Math.max(
      0,
      grossOperating - port.ledger.cargoPerMin * VESSEL_CARGO_BURST_SHARE,
    );
    // Guarantee non-negative operating flow even under 85% Emergency Furlough
    const netContinuousPerMin = Math.max(
      grossOperating * 0.05,
      grossContinuous - port.ledger.opexPerMin,
    );
    const deltaCash = (netContinuousPerMin / 60) * dtSec;
    const deltaGross = (grossContinuous / 60) * dtSec;
    state.cash += deltaCash;
    state.lifetimeRevenue += deltaGross;
  }

  // 4. Advance 5-phase vessel lifecycle & collect visible cash burst settlements
  const vesselStep = stepVessels(state, dtSec);
  if (vesselStep.events.length > 0) {
    events.push(...vesselStep.events);
  }

  // 5. Update yard buffer equilibrium
  const quayCap = port.rates.links.quay;
  const hinterlandCap = port.rates.links.hinterland;
  const inflowBias =
    quayCap + hinterlandCap > 0 ? quayCap / (quayCap + hinterlandCap) : 0.5;
  const targetFillRatio = Math.max(0.18, Math.min(0.92, inflowBias));
  const targetStored = targetFillRatio * port.yardCapacityUnits;
  const yardAlpha = 1 - Math.exp(-dtSec / 45);
  port.yardStoredUnits = Math.max(
    0,
    Math.min(
      port.yardCapacityUnits,
      port.yardStoredUnits + (targetStored - port.yardStoredUnits) * yardAlpha,
    ),
  );

  // 6. Advance active contracts (continuous throughput + vessel settlement deliveries)
  const continuousContractUnits = (port.rates.effectiveThroughput / 60) * dtSec;
  stepContracts(
    state,
    continuousContractUnits + vesselStep.deliveredCargoUnits * 0.65,
    events,
  );

  // 7. Smooth reputation EMA toward dynamic harbor quality target
  const targetRep = computeTargetReputation(port, state.managers);
  port.reputation = stepReputationEma(port.reputation, targetRep, dtSec);

  // 8. Refresh ledger snapshot if contracts or reputation changed this tick
  refreshPortEconomy(state);

  // 9. Record rolling 24-sample history every 30 sim seconds
  const prevHistBucket = Math.floor(prevClock / HISTORY_INTERVAL_SEC);
  const currHistBucket = Math.floor(state.simClockSec / HISTORY_INTERVAL_SEC);
  if (currHistBucket > prevHistBucket) {
    port.revenueHistory.push(Math.round(port.ledger.netPerMin * 100) / 100);
    port.opexHistory.push(Math.round(port.ledger.opexPerMin * 100) / 100);
    if (port.revenueHistory.length > HISTORY_MAX_SAMPLES) {
      port.revenueHistory.splice(0, port.revenueHistory.length - HISTORY_MAX_SAMPLES);
    }
    if (port.opexHistory.length > HISTORY_MAX_SAMPLES) {
      port.opexHistory.splice(0, port.opexHistory.length - HISTORY_MAX_SAMPLES);
    }

    // Emit periodic bottleneck alert if port is sharply imbalanced
    if (port.rates.balanceRatio > 0 && port.rates.balanceRatio < 0.62) {
      events.push({
        type: 'BOTTLENECK_ALERT',
        link: port.rates.bottleneckLink,
      });
    }
  }

  // 10. Stage 2 Charter readiness check
  checkStage2Readiness(state, events);

  return events;
}

/**
 * Executes a player/UI command against `state` with full validation and deterministic updates.
 */
export function applyCommand(state: GameState, cmd: SimCommand): CommandResult {
  const port = state.ports.nordhafen;
  const events: SimEvent[] = [];

  switch (cmd.type) {
    case 'BUILD_STRUCTURE': {
      const def = STAGE1_BUILDINGS[cmd.defId];
      if (!def) {
        return { ok: false, error: `Unknown building definition: ${cmd.defId}`, events };
      }
      const slot = NORDHAFEN_SLOT_MAP[cmd.slotId];
      if (!slot) {
        return { ok: false, error: `Unknown harbor slot: ${cmd.slotId}`, events };
      }
      if (slot.zone !== def.zone) {
        return {
          ok: false,
          error: `Building ${cmd.defId} requires zone ${def.zone}, not ${slot.zone}`,
          events,
        };
      }
      if (isSlotOccupied(port, cmd.slotId)) {
        return { ok: false, error: `Slot ${cmd.slotId} is already occupied`, events };
      }

      const existingCount = Object.values(port.buildings).filter(
        (b) => b.defId === cmd.defId,
      ).length;
      if (existingCount >= def.maxCount) {
        return {
          ok: false,
          error: `Maximum count (${def.maxCount}) reached for ${cmd.defId}`,
          events,
        };
      }

      const cost = getBuildCost(def, existingCount);
      if (state.cash < cost) {
        return { ok: false, error: 'Insufficient cash', events };
      }

      state.cash -= cost;
      const created = createBuilding(port, cmd.defId, cmd.slotId, 1);
      recomputeGridBonuses(port);
      refreshPortEconomy(state);

      if (Object.keys(port.buildings).length >= 5) {
        if (!state.onboarding.builtSecondBuilding) {
          state.onboarding.builtSecondBuilding = true;
          if (state.onboarding.step < 5) {
            state.cash += TUTORIAL_GRANT_BUILD_EUR;
          }
        }
        syncOnboardingStep(state);
      }

      events.push({
        type: 'BUILDING_BUILT',
        buildingId: created.id,
        defId: created.defId,
        slotId: created.slotId,
      });
      checkStage2Readiness(state, events);
      return { ok: true, events };
    }

    case 'UPGRADE_BUILDING': {
      const building = port.buildings[cmd.buildingId];
      if (!building) {
        return { ok: false, error: `Building not found: ${cmd.buildingId}`, events };
      }
      const quote = getUpgradeQuote(building, cmd.mode);
      if (quote.levelsToAdd <= 0) {
        return { ok: false, error: 'Building is already at max level', events };
      }
      if (state.cash < quote.totalCost) {
        return { ok: false, error: 'Insufficient cash', events };
      }

      state.cash -= quote.totalCost;
      building.level = quote.targetLevel;
      refreshPortEconomy(state);

      if (!state.onboarding.upgradedFirstBuilding) {
        state.onboarding.upgradedFirstBuilding = true;
        if (state.onboarding.step < 5) {
          state.cash += TUTORIAL_GRANT_UPGRADE_EUR;
        }
      }
      syncOnboardingStep(state);

      events.push({
        type: 'BUILDING_UPGRADED',
        buildingId: building.id,
        newLevel: building.level,
        milestoneHit: quote.crossesMilestone,
      });
      checkStage2Readiness(state, events);
      return { ok: true, events };
    }

    case 'TOGGLE_BUILDING': {
      const building = port.buildings[cmd.buildingId];
      if (!building) {
        return { ok: false, error: `Building not found: ${cmd.buildingId}`, events };
      }
      building.enabled = !building.enabled;
      if (!building.enabled) {
        releaseVesselsAtSlot(port, building.slotId, state.simClockSec);
      }
      recomputeGridBonuses(port);
      refreshPortEconomy(state);
      return { ok: true, events };
    }

    case 'DEMOLISH_BUILDING': {
      const building = port.buildings[cmd.buildingId];
      if (!building) {
        return { ok: false, error: `Building not found: ${cmd.buildingId}`, events };
      }
      const def = STAGE1_BUILDINGS[building.defId];
      if (!def || !def.canDemolish) {
        return { ok: false, error: 'This core harbor structure cannot be demolished', events };
      }

      const spent = def.baseBuildCost + getCumulativeUpgradeSpend(def, building.level);
      const refund = Math.round(spent * 0.5);
      const slotId = building.slotId;

      releaseVesselsAtSlot(port, slotId, state.simClockSec);
      delete port.buildings[cmd.buildingId];
      state.cash += refund;

      recomputeGridBonuses(port);
      refreshPortEconomy(state);

      events.push({
        type: 'BUILDING_DEMOLISHED',
        buildingId: cmd.buildingId,
        slotId,
        refund,
      });
      return { ok: true, events };
    }

    case 'UNLOCK_PROCESSING': {
      if (port.processingUnlocked) {
        return { ok: false, error: 'Seafood processing is already unlocked', events };
      }
      if (state.cash < STAGE1_CONSTANTS.processingUnlockCost) {
        return { ok: false, error: 'Insufficient cash', events };
      }
      state.cash -= STAGE1_CONSTANTS.processingUnlockCost;
      port.processingUnlocked = true;
      refreshPortEconomy(state);
      events.push({ type: 'PROCESSING_UNLOCKED' });
      return { ok: true, events };
    }

    case 'HIRE_MANAGER': {
      const def = STAGE1_MANAGERS[cmd.managerId];
      const mgr = state.managers[cmd.managerId];
      if (!def || !mgr) {
        return { ok: false, error: `Unknown manager: ${cmd.managerId}`, events };
      }
      if (mgr.hired) {
        return { ok: false, error: 'Manager is already hired', events };
      }
      if (state.cash < def.hireCost) {
        return { ok: false, error: 'Insufficient cash', events };
      }
      state.cash -= def.hireCost;
      mgr.hired = true;
      mgr.level = 1;
      mgr.skillActiveUntilSec = 0;
      mgr.skillCooldownUntilSec = 0;
      refreshPortEconomy(state);

      state.onboarding.hiredFirstManager = true;
      syncOnboardingStep(state);

      events.push({ type: 'MANAGER_HIRED', managerId: cmd.managerId });
      return { ok: true, events };
    }

    case 'UPGRADE_MANAGER': {
      const def = STAGE1_MANAGERS[cmd.managerId];
      const mgr = state.managers[cmd.managerId];
      if (!def || !mgr) {
        return { ok: false, error: `Unknown manager: ${cmd.managerId}`, events };
      }
      if (!mgr.hired) {
        return { ok: false, error: 'Manager must be hired before upgrading', events };
      }
      const cost = getManagerUpgradeCost(def, mgr.level);
      if (state.cash < cost) {
        return { ok: false, error: 'Insufficient cash', events };
      }
      state.cash -= cost;
      mgr.level += 1;
      refreshPortEconomy(state);
      return { ok: true, events };
    }

    case 'ACTIVATE_MANAGER_SKILL': {
      const def = STAGE1_MANAGERS[cmd.managerId];
      const mgr = state.managers[cmd.managerId];
      if (!def || !mgr) {
        return { ok: false, error: `Unknown manager: ${cmd.managerId}`, events };
      }
      if (!mgr.hired) {
        return { ok: false, error: 'Manager must be hired to activate skill', events };
      }
      if (state.simClockSec < mgr.skillCooldownUntilSec) {
        return { ok: false, error: 'Manager skill is on cooldown', events };
      }
      mgr.skillActiveUntilSec = state.simClockSec + def.skillDurationSec;
      mgr.skillCooldownUntilSec = state.simClockSec + def.skillCooldownSec;
      refreshPortEconomy(state);
      events.push({
        type: 'MANAGER_SKILL_ACTIVATED',
        managerId: cmd.managerId,
        durationSec: def.skillDurationSec,
      });
      return { ok: true, events };
    }

    case 'ACCEPT_CONTRACT': {
      const contract = port.contracts.find((c) => c.id === cmd.contractId);
      if (!contract) {
        return { ok: false, error: `Contract not found: ${cmd.contractId}`, events };
      }
      if (contract.status !== 'offered') {
        return { ok: false, error: 'Contract is not available to accept', events };
      }
      const activeCount = port.contracts.filter((c) => c.status === 'active').length;
      if (activeCount >= MAX_ACTIVE_CONTRACTS) {
        return { ok: false, error: 'Maximum active contracts reached', events };
      }
      const tmpl = STAGE1_CONTRACT_TEMPLATES.find((t) => t.id === contract.templateId);
      const durationSec = tmpl ? tmpl.durationSec : 300;
      contract.status = 'active';
      contract.acceptedAtSec = state.simClockSec;
      contract.expiresAtSec = state.simClockSec + durationSec;
      refreshPortEconomy(state);
      return { ok: true, events };
    }

    case 'PRIORITIZE_VESSEL': {
      const res = prioritizeVessel(state, cmd.vesselId);
      if (!res.ok) {
        return { ok: false, error: res.error, events };
      }
      if (!state.onboarding.dockedFirstPriority) {
        state.onboarding.dockedFirstPriority = true;
        if (state.onboarding.step < 5) {
          state.cash += TUTORIAL_GRANT_PRIORITY_EUR;
        }
      }
      syncOnboardingStep(state);
      events.push({ type: 'VESSEL_PRIORITIZED', vesselId: cmd.vesselId });
      checkStage2Readiness(state, events);
      return { ok: true, events };
    }

    case 'SET_SHIFT_POLICY': {
      port.shiftPolicy = cmd.policy;
      refreshPortEconomy(state);
      return { ok: true, events };
    }

    case 'SET_SPEED': {
      state.speed = cmd.speed;
      return { ok: true, events };
    }

    case 'CLAIM_BRIDGE_GRANT': {
      const sinceLast = state.simClockSec - port.lastBridgeGrantSec;
      if (sinceLast < STAGE1_CONSTANTS.bridgeGrantCooldownSec) {
        return { ok: false, error: 'Bridge grant is on cooldown', events };
      }
      if (state.cash >= BRIDGE_GRANT_THRESHOLD_CASH) {
        return {
          ok: false,
          error: `Bridge grant is only available below €${BRIDGE_GRANT_THRESHOLD_CASH}`,
          events,
        };
      }
      const amount = Math.max(200, Math.min(500, Math.round(port.ledger.grossPerMin * 2.5)));
      state.cash += amount;
      port.lastBridgeGrantSec = state.simClockSec;
      events.push({ type: 'BRIDGE_GRANT_CLAIMED', amount });
      return { ok: true, events };
    }

    case 'UPDATE_SETTINGS': {
      const p = cmd.patch;
      if (p.locale !== undefined) state.settings.locale = p.locale;
      if (p.theme !== undefined) state.settings.theme = p.theme;
      if (p.quality !== undefined) state.settings.quality = p.quality;
      if (p.reducedMotion !== undefined) state.settings.reducedMotion = p.reducedMotion;
      if (p.colorblindMode !== undefined) state.settings.colorblindMode = p.colorblindMode;
      if (p.soundEnabled !== undefined) state.settings.soundEnabled = p.soundEnabled;
      if (p.ambientVolume !== undefined && Number.isFinite(p.ambientVolume)) {
        state.settings.ambientVolume = Math.max(0, Math.min(1, p.ambientVolume));
      }
      if (p.sfxVolume !== undefined && Number.isFinite(p.sfxVolume)) {
        state.settings.sfxVolume = Math.max(0, Math.min(1, p.sfxVolume));
      }
      return { ok: true, events };
    }

    case 'SKIP_ONBOARDING': {
      state.onboarding.step = 5;
      return { ok: true, events };
    }

    case 'RESET_NEW_GAME': {
      const nextSeed = cmd.seed ?? normalizeSeed(state.seed + 1);
      const preservedSettings = { ...state.settings };
      const fresh = createInitialGameState(nextSeed, preservedSettings.locale);
      fresh.settings = preservedSettings;
      Object.assign(state, fresh);
      return { ok: true, events };
    }
  }
}
