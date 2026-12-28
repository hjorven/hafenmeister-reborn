import { describe, expect, it } from 'vitest';
import { STAGE1_BUILDINGS, STAGE1_CONSTANTS, getMilestoneMultiplier } from '../../src/data/buildings';
import {
  computeBilledLinkCapacity,
  computePortEconomy,
  getEffectiveBuildingCapacity,
  getUpgradeQuote,
} from '../../src/sim/economy';
import { applyCommand, createInitialGameState, stepSimulation } from '../../src/sim/engine';
import { MAX_SYNERGY_BONUS, previewPlacementSynergy, recomputeGridBonuses } from '../../src/sim/gridGraph';
import { nextRandom, pick, randInt } from '../../src/sim/prng';
import { MAX_ACTIVE_VESSELS } from '../../src/sim/vessels';

describe('PRNG determinism', () => {
  it('produces identical sequences for the same seed', () => {
    const a = { rngState: 424242 };
    const b = { rngState: 424242 };

    const seqA = Array.from({ length: 20 }, () => nextRandom(a));
    const seqB = Array.from({ length: 20 }, () => nextRandom(b));

    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }

    expect(randInt(a, 5, 10)).toBe(randInt(b, 5, 10));
    expect(pick(a, ['alpha', 'beta', 'gamma'])).toBe(pick(b, ['alpha', 'beta', 'gamma']));
  });
});

describe('Simulation determinism and initial Stage 1 state', () => {
  it('initializes Nordhafen with 4 starter buildings, €550 cash, 2 active vessels, and healthy OpEx', () => {
    const state = createInitialGameState(1337, 'en');
    const port = state.ports.nordhafen;

    expect(state.cash).toBe(STAGE1_CONSTANTS.startingCash);
    expect(Object.keys(port.buildings)).toHaveLength(4);
    expect(Object.keys(port.vessels)).toHaveLength(2);
    expect(port.contracts.length).toBeGreaterThanOrEqual(2);
    expect(port.rates.effectiveThroughput).toBeGreaterThan(0);
    expect(port.ledger.opexZone).toBe('healthy');
    expect(port.ledger.opexRatio).toBeGreaterThan(0.24);
    expect(port.ledger.opexRatio).toBeLessThan(0.42);
    expect(port.ledger.furloughActive).toBe(false);
  });

  it('produces bit-for-bit identical states from identical seeds and command streams', () => {
    const runSession = () => {
      const state = createInitialGameState(98765, 'de');
      const firstVesselId = Object.keys(state.ports.nordhafen.vessels)[0]!;
      applyCommand(state, { type: 'PRIORITIZE_VESSEL', vesselId: firstVesselId });
      applyCommand(state, { type: 'UPGRADE_BUILDING', buildingId: 'b_1', mode: 'x1' });
      for (let i = 0; i < 180; i++) {
        stepSimulation(state, 1);
      }
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'harbormaster_office',
        slotId: 'yard_office',
      });
      for (let i = 0; i < 120; i++) {
        stepSimulation(state, 1);
      }
      return state;
    };

    const runA = runSession();
    const runB = runSession();

    expect(runA).toEqual(runB);
  });
});

describe('Grid synergies, building, upgrading, toggling, and demolishing', () => {
  it('previews and applies adjacency synergies capped at +36%', () => {
    const state = createInitialGameState(101);
    const port = state.ports.nordhafen;

    // seafood_shed on yard_seafood is adjacent to timber_pier (berth_1) & coastal_gate (corridor_gate): +18% + 18% = +36%
    const shed = Object.values(port.buildings).find((b) => b.defId === 'seafood_shed')!;
    expect(shed.synergyBonus).toBeCloseTo(MAX_SYNERGY_BONUS, 4);
    expect(shed.synergyPartners).toHaveLength(2);

    // Preview placing seaside_bistro on yard_bistro (adjacent to yard_seafood -> not target, wait: targets timber_pier, harbormaster_office, marina_parking)
    // First place timber_pier on berth_2 and marina_parking on corridor_parking, then preview seaside_bistro on yard_bistro
    state.cash = 10000;
    expect(
      applyCommand(state, { type: 'BUILD_STRUCTURE', defId: 'timber_pier', slotId: 'berth_2' }).ok,
    ).toBe(true);
    expect(
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'marina_parking',
        slotId: 'corridor_parking',
      }).ok,
    ).toBe(true);

    const preview = previewPlacementSynergy(port, 'seaside_bistro', 'yard_bistro');
    // seaside_bistro targets timber_pier (+20%) and marina_parking (+20%) -> raw 40%, capped at 36%!
    expect(preview.synergyBonus).toBe(MAX_SYNERGY_BONUS);
    expect(preview.partnerBuildingIds).toHaveLength(2);
    expect(preview.affectedPartners.length).toBeGreaterThanOrEqual(1);

    const buildRes = applyCommand(state, {
      type: 'BUILD_STRUCTURE',
      defId: 'seaside_bistro',
      slotId: 'yard_bistro',
    });
    expect(buildRes.ok).toBe(true);
    const bistro = Object.values(port.buildings).find((b) => b.defId === 'seaside_bistro')!;
    expect(bistro.synergyBonus).toBe(MAX_SYNERGY_BONUS);
  });

  it('validates zone compatibility, occupancy, and maxCount', () => {
    const state = createInitialGameState(102);
    state.cash = 10000;

    // Wrong zone
    expect(
      applyCommand(state, { type: 'BUILD_STRUCTURE', defId: 'timber_pier', slotId: 'yard_office' })
        .ok,
    ).toBe(false);

    // Already occupied slot
    expect(
      applyCommand(state, { type: 'BUILD_STRUCTURE', defId: 'timber_pier', slotId: 'berth_1' }).ok,
    ).toBe(false);

    // Build 1 harbormaster_office (maxCount: 1), then second fails
    expect(
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'harbormaster_office',
        slotId: 'yard_office',
      }).ok,
    ).toBe(true);
    expect(
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'harbormaster_office',
        slotId: 'yard_east',
      }).ok,
    ).toBe(false);
  });

  it('quotes and applies x1, x10, and next milestone upgrades accurately', () => {
    const state = createInitialGameState(103);
    const port = state.ports.nordhafen;
    const beacons = port.buildings.b_1!;
    state.cash = 1_000_000;

    const q1 = getUpgradeQuote(beacons, 'x1');
    expect(q1.levelsToAdd).toBe(1);
    expect(q1.targetLevel).toBe(2);
    expect(q1.totalCost).toBe(STAGE1_BUILDINGS.marina_beacons!.baseUpgradeCost);
    expect(q1.crossesMilestone).toBe(false);

    const qNext = getUpgradeQuote(beacons, 'next');
    expect(qNext.targetLevel).toBe(10);
    expect(qNext.levelsToAdd).toBe(9);
    expect(qNext.crossesMilestone).toBe(true);

    const res = applyCommand(state, { type: 'UPGRADE_BUILDING', buildingId: 'b_1', mode: 'next' });
    expect(res.ok).toBe(true);
    expect(beacons.level).toBe(10);
    expect(res.events.some((e) => e.type === 'BUILDING_UPGRADED' && e.milestoneHit)).toBe(true);
    expect(getMilestoneMultiplier(10)).toBe(1.5);

    const capLv10 = getEffectiveBuildingCapacity(beacons, state.managers, 0, 'standard');
    expect(capLv10).toBeCloseTo(
      STAGE1_BUILDINGS.marina_beacons!.baseCapacity * 10 * 1.5,
      3,
    );

    const q10 = getUpgradeQuote(beacons, 'x10');
    expect(q10.targetLevel).toBe(20);
    expect(q10.levelsToAdd).toBe(10);
    expect(q10.crossesMilestone).toBe(false);
  });

  it('handles toggling and demolishing with refund and core-building protection', () => {
    const state = createInitialGameState(104);
    const port = state.ports.nordhafen;
    state.cash = 5000;

    // Core non-demolishable structure rejected
    expect(applyCommand(state, { type: 'DEMOLISH_BUILDING', buildingId: 'b_1' }).ok).toBe(false);

    // Build and demolish seaside_bistro
    const build = applyCommand(state, {
      type: 'BUILD_STRUCTURE',
      defId: 'seaside_bistro',
      slotId: 'yard_bistro',
    });
    expect(build.ok).toBe(true);
    const builtEvent = build.events.find((e) => e.type === 'BUILDING_BUILT');
    expect(builtEvent).toBeDefined();
    const bistroId = builtEvent?.type === 'BUILDING_BUILT' ? builtEvent.buildingId : '';

    // Disable building -> 0 capacity
    expect(applyCommand(state, { type: 'TOGGLE_BUILDING', buildingId: bistroId }).ok).toBe(true);
    expect(port.buildings[bistroId]!.enabled).toBe(false);
    expect(
      getEffectiveBuildingCapacity(port.buildings[bistroId]!, state.managers, 0, 'standard'),
    ).toBe(0);

    // Demolish -> 50% refund of baseBuildCost
    const cashBefore = state.cash;
    const demo = applyCommand(state, { type: 'DEMOLISH_BUILDING', buildingId: bistroId });
    expect(demo.ok).toBe(true);
    expect(port.buildings[bistroId]).toBeUndefined();
    expect(state.cash).toBe(cashBefore + Math.round(STAGE1_BUILDINGS.seaside_bistro!.baseBuildCost * 0.5));
  });
});

describe('Phase 3 Economy: Three-Zone OpEx & Emergency Furlough anti-softlock', () => {
  it('computes Three-Zone capacity billing across active, Zone 1, Zone 2, and Zone 3', () => {
    const tEff = 10;
    // Active only
    expect(computeBilledLinkCapacity(10, tEff)).toBeCloseTo(10, 5);
    // Zone 1 headroom (1.38 * 10 = 13.8): 10 + 3.8 * 0.20 = 10.76
    expect(computeBilledLinkCapacity(13.8, tEff)).toBeCloseTo(10.76, 5);
    // Zone 2 overbuilt (2.70 * 10 = 27.0): 10.76 + 13.2 * 1.35 = 28.58
    expect(computeBilledLinkCapacity(27.0, tEff)).toBeCloseTo(28.58, 5);
    // Zone 3 mothball (37.0): 28.58 + 10 * 0.35 = 32.08
    expect(computeBilledLinkCapacity(37.0, tEff)).toBeCloseTo(32.08, 5);
  });

  it('triggers Emergency Furlough cap at 85% gross revenue under extreme overbuilding and prevents bankruptcy', () => {
    const state = createInitialGameState(105);
    const port = state.ports.nordhafen;
    // Artificially massively overbuild yard while approach stays Lv 1
    port.buildings.b_3!.level = 80;
    recomputeGridBonuses(port);

    const econ = computePortEconomy(port, state.markets, state.managers, 0);
    expect(econ.ledger.furloughActive).toBe(true);
    expect(econ.ledger.opexRatio).toBeLessThanOrEqual(0.850001);
    expect(econ.ledger.netPerMin).toBeGreaterThan(0);

    // Even when stepping 300 ticks with €0 starting cash, cash strictly increases!
    state.cash = 0;
    for (let i = 0; i < 300; i++) {
      stepSimulation(state, 1);
      expect(state.cash).toBeGreaterThanOrEqual(0);
    }
    expect(state.cash).toBeGreaterThan(0);
  });

  it('prevents bankruptcy when an entire link is disabled (0 throughput standby)', () => {
    const state = createInitialGameState(106);
    state.cash = 100;
    applyCommand(state, { type: 'TOGGLE_BUILDING', buildingId: 'b_1' }); // disable only approach building

    for (let i = 0; i < 60; i++) {
      stepSimulation(state, 1);
    }
    expect(state.ports.nordhafen.rates.effectiveThroughput).toBe(0);
    expect(state.ports.nordhafen.ledger.opexPerMin).toBe(0);
    expect(state.cash).toBeGreaterThanOrEqual(100);
  });
});

describe('Managers, vessels, contracts, and utility commands', () => {
  it('hires, upgrades, and activates manager skills with cooldown enforcement', () => {
    const state = createInitialGameState(107);
    state.cash = 10000;

    const baseQuay = state.ports.nordhafen.rates.links.quay;
    expect(applyCommand(state, { type: 'HIRE_MANAGER', managerId: 'lukas_weber' }).ok).toBe(true);
    const hiredQuay = state.ports.nordhafen.rates.links.quay;
    expect(hiredQuay).toBeGreaterThan(baseQuay * 1.14);

    // Activate skill
    const act = applyCommand(state, {
      type: 'ACTIVATE_MANAGER_SKILL',
      managerId: 'lukas_weber',
    });
    expect(act.ok).toBe(true);
    const boostedQuay = state.ports.nordhafen.rates.links.quay;
    expect(boostedQuay).toBeGreaterThan(hiredQuay * 1.4);

    // Cooldown prevents immediate re-activation
    expect(
      applyCommand(state, { type: 'ACTIVATE_MANAGER_SKILL', managerId: 'lukas_weber' }).ok,
    ).toBe(false);

    // Upgrade manager increases passive bonus further
    expect(applyCommand(state, { type: 'UPGRADE_MANAGER', managerId: 'lukas_weber' }).ok).toBe(
      true,
    );
    expect(state.managers.lukas_weber!.level).toBe(2);
  });

  it('runs vessel 5-phase lifecycle cleanly without deadlock and completes accepted contracts', () => {
    const state = createInitialGameState(108);
    const port = state.ports.nordhafen;
    const firstOffer = port.contracts[0]!;
    expect(applyCommand(state, { type: 'ACCEPT_CONTRACT', contractId: firstOffer.id }).ok).toBe(
      true,
    );

    // Prioritize initial working vessel
    const workingVessel = Object.values(port.vessels).find((v) => v.phase === 'working')!;
    const prevDuration = workingVessel.phaseDurationSec;
    expect(applyCommand(state, { type: 'PRIORITIZE_VESSEL', vesselId: workingVessel.id }).ok).toBe(
      true,
    );
    expect(workingVessel.priority).toBe(true);
    expect(workingVessel.phaseDurationSec).toBeLessThan(prevDuration);

    let settledCount = 0;
    let contractCompleted = false;

    for (let t = 0; t < 400; t++) {
      const evs = stepSimulation(state, 1);
      expect(Object.keys(port.vessels).length).toBeLessThanOrEqual(MAX_ACTIVE_VESSELS);
      for (const e of evs) {
        if (e.type === 'VESSEL_SETTLED') settledCount += 1;
        if (e.type === 'CONTRACT_COMPLETED') contractCompleted = true;
      }
    }

    expect(settledCount).toBeGreaterThan(5);
    expect(port.totalVesselsServiced).toBe(settledCount);
    expect(contractCompleted).toBe(true);
  });

  it('supports unlocking processing, shift policies, bridge grant, settings, and reset', () => {
    const state = createInitialGameState(109);
    state.cash = 2000;

    expect(applyCommand(state, { type: 'UNLOCK_PROCESSING' }).ok).toBe(true);
    expect(state.ports.nordhafen.processingUnlocked).toBe(true);
    expect(state.ports.nordhafen.ledger.processingPerMin).toBeGreaterThan(0);

    // Shift policies change throughput & OpEx
    const stdThroughput = state.ports.nordhafen.rates.effectiveThroughput;
    applyCommand(state, { type: 'SET_SHIFT_POLICY', policy: 'night_watch' });
    expect(state.ports.nordhafen.rates.effectiveThroughput).toBeGreaterThan(stdThroughput);
    applyCommand(state, { type: 'SET_SHIFT_POLICY', policy: 'eco_shift' });
    expect(state.ports.nordhafen.rates.effectiveThroughput).toBeLessThan(stdThroughput);

    // Bridge grant works below €500 and enforces 1h cooldown
    state.cash = 100;
    const grant = applyCommand(state, { type: 'CLAIM_BRIDGE_GRANT' });
    expect(grant.ok).toBe(true);
    expect(state.cash).toBeGreaterThan(250);
    state.cash = 50;
    expect(applyCommand(state, { type: 'CLAIM_BRIDGE_GRANT' }).ok).toBe(false);

    // Settings update & skip onboarding & reset
    applyCommand(state, {
      type: 'UPDATE_SETTINGS',
      patch: { locale: 'en', soundEnabled: false, sfxVolume: 1.5 },
    });
    expect(state.settings.locale).toBe('en');
    expect(state.settings.sfxVolume).toBe(1);

    applyCommand(state, { type: 'SKIP_ONBOARDING' });
    expect(state.onboarding.step).toBe(5);

    applyCommand(state, { type: 'RESET_NEW_GAME', seed: 555 });
    expect(state.seed).toBe(555);
    expect(state.cash).toBe(STAGE1_CONSTANTS.startingCash);
    expect(state.settings.locale).toBe('en');
    expect(state.onboarding.step).toBe(0);
  });

  it('awards one-time Tutorial Milestone Grants (+€150, +€350, +€250) and never on SKIP_ONBOARDING', () => {
    const state = createInitialGameState(110);
    const port = state.ports.nordhafen;

    // 1. First prioritized vessel grants +€150 once
    const vessels = Object.values(port.vessels);
    const cashBeforePrio = state.cash;
    expect(applyCommand(state, { type: 'PRIORITIZE_VESSEL', vesselId: vessels[0]!.id }).ok).toBe(
      true,
    );
    expect(state.cash).toBe(cashBeforePrio + 150);
    // Second vessel priority does not re-grant
    expect(applyCommand(state, { type: 'PRIORITIZE_VESSEL', vesselId: vessels[1]!.id }).ok).toBe(
      true,
    );
    expect(state.cash).toBe(cashBeforePrio + 150);

    // 2. First building upgrade grants +€350 once (even if upgrading Timber Pier twice, player stays >= €340!)
    const pier = Object.values(port.buildings).find((b) => b.defId === 'timber_pier')!;
    const q1 = getUpgradeQuote(pier, 'x1');
    const cashBeforeUpg1 = state.cash;
    expect(applyCommand(state, { type: 'UPGRADE_BUILDING', buildingId: pier.id, mode: 'x1' }).ok).toBe(
      true,
    );
    expect(state.cash).toBe(cashBeforeUpg1 - q1.totalCost + 350);

    const q2 = getUpgradeQuote(pier, 'x1');
    const cashBeforeUpg2 = state.cash;
    expect(applyCommand(state, { type: 'UPGRADE_BUILDING', buildingId: pier.id, mode: 'x1' }).ok).toBe(
      true,
    );
    expect(state.cash).toBe(cashBeforeUpg2 - q2.totalCost); // strictly one-time
    expect(state.cash).toBeGreaterThanOrEqual(STAGE1_BUILDINGS.harbormaster_office!.baseBuildCost);

    // 3. First new structure (5th building) grants +€250 once
    const cashBeforeBuild1 = state.cash;
    const officeCost = STAGE1_BUILDINGS.harbormaster_office!.baseBuildCost;
    expect(
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'harbormaster_office',
        slotId: 'yard_office',
      }).ok,
    ).toBe(true);
    expect(state.cash).toBe(cashBeforeBuild1 - officeCost + 250);

    // Second new structure does not re-grant
    const cashBeforeBuild2 = state.cash;
    const bistroCost = STAGE1_BUILDINGS.seaside_bistro!.baseBuildCost;
    expect(
      applyCommand(state, {
        type: 'BUILD_STRUCTURE',
        defId: 'seaside_bistro',
        slotId: 'yard_bistro',
      }).ok,
    ).toBe(true);
    expect(state.cash).toBe(cashBeforeBuild2 - bistroCost);

    // SKIP_ONBOARDING grants nothing and suppresses later tutorial grants
    const skipped = createInitialGameState(111);
    const startCash = skipped.cash;
    expect(applyCommand(skipped, { type: 'SKIP_ONBOARDING' }).ok).toBe(true);
    expect(skipped.cash).toBe(startCash);
    const skipVessel = Object.values(skipped.ports.nordhafen.vessels)[0]!;
    expect(applyCommand(skipped, { type: 'PRIORITIZE_VESSEL', vesselId: skipVessel.id }).ok).toBe(
      true,
    );
    expect(skipped.cash).toBe(startCash);
  });
});
