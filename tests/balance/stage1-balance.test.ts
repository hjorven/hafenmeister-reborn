import { describe, expect, it } from 'vitest';
import { STAGE1_BUILDINGS, STAGE1_CONSTANTS } from '../../src/data/buildings';
import { STAGE1_MANAGERS } from '../../src/data/entities';
import { getBuildCost, getUpgradeQuote } from '../../src/sim/economy';
import { applyCommand, createInitialGameState, stepSimulation } from '../../src/sim/engine';
import { getAvailableSlotsForBuilding, previewPlacementSynergy } from '../../src/sim/gridGraph';
import type { GameState } from '../../src/types/state';

/**
 * Picks the highest-synergy empty slot for `defId` and builds it if affordable.
 */
function tryBuildBestSlot(state: GameState, defId: string): boolean {
  const port = state.ports.nordhafen;
  const def = STAGE1_BUILDINGS[defId];
  if (!def) return false;

  const existingCount = Object.values(port.buildings).filter((b) => b.defId === defId).length;
  if (existingCount >= def.maxCount) return false;

  const cost = getBuildCost(def, existingCount);
  if (state.cash < cost) return false;

  const slots = getAvailableSlotsForBuilding(port, defId);
  if (slots.length === 0) return false;

  slots.sort((a, b) => {
    const pA = previewPlacementSynergy(port, defId, a.id);
    const pB = previewPlacementSynergy(port, defId, b.id);
    const scoreA = pA.synergyBonus + pA.haulEfficiency * 0.5;
    const scoreB = pB.synergyBonus + pB.haulEfficiency * 0.5;
    return scoreB - scoreA;
  });

  return applyCommand(state, { type: 'BUILD_STRUCTURE', defId, slotId: slots[0]!.id }).ok;
}

/**
 * Active Stage 1 player policy:
 * - Prioritizes working/berthing vessels
 * - Accepts offered contracts
 * - Activates manager skills off cooldown
 * - Builds key harbor facilities & hires managers
 * - Upgrades the current bottleneck link while holding cash once close to Stage 2 Charter
 */
function runActivePlayerDecision(state: GameState): void {
  const port = state.ports.nordhafen;

  // 1. Prioritize any unprioritized working vessel
  for (const vessel of Object.values(port.vessels)) {
    if (!vessel.priority && (vessel.phase === 'working' || vessel.phase === 'berthing')) {
      applyCommand(state, { type: 'PRIORITIZE_VESSEL', vesselId: vessel.id });
      break;
    }
  }

  // 2. Accept offered contract if none active
  const activeContracts = port.contracts.filter((c) => c.status === 'active').length;
  if (activeContracts < 1) {
    const offer = port.contracts.find((c) => c.status === 'offered');
    if (offer) {
      applyCommand(state, { type: 'ACCEPT_CONTRACT', contractId: offer.id });
    }
  }

  // 3. Activate ready manager skills
  for (const mgr of Object.values(state.managers)) {
    if (mgr.hired && state.simClockSec >= mgr.skillCooldownUntilSec) {
      applyCommand(state, { type: 'ACTIVATE_MANAGER_SKILL', managerId: mgr.id });
    }
  }

  // Once full Stage 1 harbor is humming (>= €150/min net) and rep >= 1.85★, save for Stage 2 Charter (€8,500)
  const readyToSaveForCharter =
    port.ledger.netPerMin >= 150 &&
    port.reputation >= STAGE1_CONSTANTS.stage2CharterRep &&
    port.processingUnlocked &&
    state.managers.lukas_weber!.hired &&
    state.managers.klara_brandt!.hired;

  if (readyToSaveForCharter) {
    return;
  }

  // 4. Build core Stage 1 marina expansion in balanced order
  const buildOrder = [
    'harbormaster_office',
    'timber_pier',
    'seaside_bistro',
    'marina_parking',
    'fuel_pontoon',
    'chandlery_workshop',
  ];
  for (const defId of buildOrder) {
    if (tryBuildBestSlot(state, defId)) {
      return;
    }
  }

  // 5. Hire Lukas Weber, unlock seafood processing, then hire Klara Brandt
  if (!state.managers.lukas_weber!.hired) {
    if (state.cash >= STAGE1_MANAGERS.lukas_weber!.hireCost) {
      applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'lukas_weber' });
    }
    return;
  }

  if (!port.processingUnlocked && port.ledger.netPerMin >= 45) {
    if (state.cash >= STAGE1_CONSTANTS.processingUnlockCost) {
      applyCommand(state, { type: 'UNLOCK_PROCESSING' });
    }
    return;
  }

  if (!state.managers.klara_brandt!.hired && port.processingUnlocked && port.ledger.netPerMin >= 90) {
    if (state.cash >= STAGE1_MANAGERS.klara_brandt!.hireCost) {
      applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'klara_brandt' });
    }
    return;
  }

  // 6. Upgrade the cheapest building on the current bottleneck link
  const bottleneck = port.rates.bottleneckLink;
  const candidates = Object.values(port.buildings)
    .filter((b) => b.enabled && STAGE1_BUILDINGS[b.defId]?.link === bottleneck)
    .map((b) => ({ b, quote: getUpgradeQuote(b, 'x1') }))
    .sort((a, b) => a.quote.totalCost - b.quote.totalCost);

  const best = candidates[0];
  if (best && state.cash >= best.quote.totalCost && best.quote.totalCost < 1200) {
    applyCommand(state, { type: 'UPGRADE_BUILDING', buildingId: best.b.id, mode: 'x1' });
  }
}

describe('Stage 1 (Nordhafen Coastal Marina) Balance Verification', () => {
  it('reaches Stage 2 Charter (€8,500 + 1.85★) smoothly within 45-90 min with healthy 26%-40% OpEx', () => {
    const state = createInitialGameState(2026, 'de');
    const port = state.ports.nordhafen;

    let stage2ReadyAtSec: number | null = null;
    const opexSamples: number[] = [];

    const maxSimSec = 95 * 60; // 95 min cap
    for (let t = 1; t <= maxSimSec; t++) {
      const events = stepSimulation(state, 1);

      // Active player checks in every 10 simulated seconds
      if (t % 10 === 0) {
        runActivePlayerDecision(state);
      }

      if (t % 60 === 0) {
        opexSamples.push(port.ledger.opexRatio);
      }

      expect(Number.isFinite(state.cash)).toBe(true);
      expect(state.cash).toBeGreaterThanOrEqual(0);
      expect(port.reputation).toBeGreaterThanOrEqual(1.0);
      expect(port.reputation).toBeLessThanOrEqual(5.0);

      if (
        stage2ReadyAtSec === null &&
        (events.some((e) => e.type === 'STAGE2_READY') || port.stage2ReadyNotified)
      ) {
        stage2ReadyAtSec = t;
        break;
      }
    }

    expect(stage2ReadyAtSec).not.toBeNull();
    const minutesToCharter = (stage2ReadyAtSec ?? 0) / 60;
    const avgOpexRatio =
      opexSamples.reduce((acc, v) => acc + v, 0) / Math.max(1, opexSamples.length);

    expect(minutesToCharter).toBeGreaterThanOrEqual(45);
    expect(minutesToCharter).toBeLessThanOrEqual(90);
    expect(avgOpexRatio).toBeGreaterThanOrEqual(0.26);
    expect(avgOpexRatio).toBeLessThanOrEqual(0.40);
    expect(state.cash).toBeGreaterThanOrEqual(STAGE1_CONSTANTS.stage2CharterCash);
    expect(port.reputation).toBeGreaterThanOrEqual(STAGE1_CONSTANTS.stage2CharterRep);
  });

  it('never softlocks for a passive player who makes zero decisions for 60 minutes', () => {
    const state = createInitialGameState(2027, 'en');
    for (let t = 0; t < 3600; t++) {
      stepSimulation(state, 1);
      expect(state.cash).toBeGreaterThan(0);
    }
    expect(state.cash).toBeGreaterThan(1000);
    expect(state.ports.nordhafen.totalVesselsServiced).toBeGreaterThan(40);
    expect(state.ports.nordhafen.ledger.opexZone).toBe('healthy');
  });
});
