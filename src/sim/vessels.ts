import { STAGE1_BUILDINGS } from '../data/buildings';
import { STAGE1_VESSELS, VESSEL_NAMES } from '../data/entities';
import { NORDHAFEN_SLOT_MAP, NORDHAFEN_SPLINES, type HarborSlotDef } from '../data/nordhafen';
import type { SimEvent } from '../types/commands';
import type { GameState, PortState, VesselClassId, VesselEntity } from '../types/state';
import { VESSEL_CARGO_BURST_SHARE } from './economy';
import { nextRandom, pick, randInt } from './prng';

export const MAX_ACTIVE_VESSELS = 8;
export const APPROACH_DURATION_SEC = 10;
export const BERTHING_DURATION_SEC = 6;
export const DEPARTING_DURATION_SEC = 10;
export const ANCHOR_MAX_WAIT_SEC = 120;

const MAX_ANCHORAGE_BUOYS = NORDHAFEN_SPLINES.anchorageBuoys.length; // 4

export interface VesselStepResult {
  events: SimEvent[];
  deliveredCargoUnits: number;
}

/** Returns all built & enabled `WATER_BERTH` harbor slots sorted by berthBayIndex. */
export function getActiveBerthSlots(port: PortState): HarborSlotDef[] {
  const slots: HarborSlotDef[] = [];
  for (const building of Object.values(port.buildings)) {
    if (!building.enabled) continue;
    const def = STAGE1_BUILDINGS[building.defId];
    const slot = NORDHAFEN_SLOT_MAP[building.slotId];
    if (!def || !slot) continue;
    if (slot.zone === 'WATER_BERTH' && slot.berthBayIndex !== undefined) {
      slots.push(slot);
    }
  }
  slots.sort((a, b) => (a.berthBayIndex ?? 0) - (b.berthBayIndex ?? 0));
  return slots;
}

function getOccupiedBerthSlotIds(port: PortState): Set<string> {
  const occupied = new Set<string>();
  for (const vessel of Object.values(port.vessels)) {
    if (
      vessel.berthSlotId !== null &&
      (vessel.phase === 'berthing' || vessel.phase === 'working')
    ) {
      occupied.add(vessel.berthSlotId);
    }
  }
  return occupied;
}

function findFreeBerthSlot(port: PortState): HarborSlotDef | null {
  const activeBerths = getActiveBerthSlots(port);
  if (activeBerths.length === 0) return null;
  const occupied = getOccupiedBerthSlotIds(port);
  for (const slot of activeBerths) {
    if (!occupied.has(slot.id)) {
      return slot;
    }
  }
  return null;
}

function findFreeAnchorageBuoy(port: PortState): number | null {
  const used = new Set<number>();
  for (const vessel of Object.values(port.vessels)) {
    if (vessel.phase === 'anchored') {
      used.add(vessel.laneIndex);
    }
  }
  for (let idx = 0; idx < MAX_ANCHORAGE_BUOYS; idx++) {
    if (!used.has(idx)) return idx;
  }
  return null;
}

function chooseVesselClass(state: GameState): VesselClassId {
  const port = state.ports.nordhafen;
  const roll = nextRandom(state);
  const yachtWeight = Math.min(0.32, 0.18 + (port.reputation - 1.0) * 0.05);
  const cutterWeight = 0.36;
  if (roll < yachtWeight) return 'motor_yacht';
  if (roll < yachtWeight + cutterWeight) return 'fishing_cutter';
  return 'sailboat';
}

function computeVesselWorkDurationSec(
  classId: VesselClassId,
  port: PortState,
  priority: boolean,
): number {
  const def = STAGE1_VESSELS[classId];
  const activeBerths = Math.max(1, getActiveBerthSlots(port).length);
  const quayPerBerth = port.rates.links.quay / activeBerths;
  // Slightly faster working as quay upgrades scale, bounded so visuals stay readable
  const speedScale = Math.max(0.85, Math.min(1.65, Math.pow(Math.max(1, quayPerBerth / 6.5), 0.25)));
  const priorityMult = priority ? 1.5 : 1.0;
  return Math.max(6, Math.round((def.baseWorkDurationSec / (speedScale * priorityMult)) * 10) / 10);
}

function computeVesselCargoAndPayout(
  classId: VesselClassId,
  port: PortState,
): { cargoUnits: number; payoutEstimate: number } {
  const def = STAGE1_VESSELS[classId];
  const activeBerths = Math.max(1, getActiveBerthSlots(port).length);
  const throughputScale = Math.max(
    1,
    port.rates.effectiveThroughput / Math.max(6.5, activeBerths * 7.5),
  );
  const cargoUnits = Math.max(
    def.baseCargoUnits,
    Math.round(def.baseCargoUnits * Math.pow(throughputScale, 0.45)),
  );

  // Align expected burst payouts with VESSEL_CARGO_BURST_SHARE of cargo revenue
  const expectedVesselsPerMin = Math.max(1.8, activeBerths * 2.2);
  const baselineBurst = (port.ledger.cargoPerMin * VESSEL_CARGO_BURST_SHARE) / expectedVesselsPerMin;
  const classFactor = def.basePayoutFactor * (def.baseCargoUnits / 6.35);
  const payoutEstimate = Math.max(0.5, Math.round(baselineBurst * classFactor * 100) / 100);

  return { cargoUnits, payoutEstimate };
}

function spawnVessel(state: GameState, forcedClass?: VesselClassId): VesselEntity {
  const port = state.ports.nordhafen;
  const classId = forcedClass ?? chooseVesselClass(state);
  const def = STAGE1_VESSELS[classId];
  const id = `v_${port.nextVesselSeq}`;
  port.nextVesselSeq += 1;

  const { cargoUnits, payoutEstimate } = computeVesselCargoAndPayout(classId, port);
  const activeNames = new Set(Object.values(port.vessels).map((v) => v.name));
  const availableNames = VESSEL_NAMES.filter((n) => !activeNames.has(n));
  const chosenName = availableNames.length > 0 ? pick(state, availableNames) : pick(state, VESSEL_NAMES);
  const vessel: VesselEntity = {
    id,
    classId,
    name: chosenName,
    colorIndex: randInt(state, 0, Math.max(0, def.hullPalette.length - 1)),
    phase: 'approaching',
    phaseStartedAtSec: state.simClockSec,
    phaseDurationSec: APPROACH_DURATION_SEC,
    laneIndex: 0,
    berthSlotId: null,
    cargoUnits,
    payoutEstimate,
    priority: false,
  };

  port.vessels[id] = vessel;
  return vessel;
}

/**
 * Seeds 2 active vessels at game start (1 working at `berth_1`, 1 approaching)
 * so the 3D harbor is immediately alive on frame 1.
 */
export function createInitialVessels(state: GameState): void {
  const port = state.ports.nordhafen;
  port.vessels = {};

  const activeBerths = getActiveBerthSlots(port);
  const firstBerth = activeBerths[0];

  if (firstBerth) {
    const working = spawnVessel(state, 'fishing_cutter');
    working.phase = 'working';
    working.berthSlotId = firstBerth.id;
    working.laneIndex = firstBerth.berthBayIndex ?? 0;
    working.phaseDurationSec = computeVesselWorkDurationSec(working.classId, port, false);
    working.phaseStartedAtSec = state.simClockSec - Math.min(6, working.phaseDurationSec * 0.35);
  }

  const approaching = spawnVessel(state, 'sailboat');
  approaching.phase = 'approaching';
  approaching.phaseStartedAtSec = state.simClockSec - 2;
  approaching.phaseDurationSec = APPROACH_DURATION_SEC;
}

/**
 * Releases any vessel currently berthing/working at a demolished or disabled berth slot
 * straight into `departing` so no vessel can ever deadlock on a missing berth.
 */
export function releaseVesselsAtSlot(
  port: PortState,
  slotId: string,
  simClockSec: number,
): void {
  for (const vessel of Object.values(port.vessels)) {
    if (
      vessel.berthSlotId === slotId &&
      (vessel.phase === 'berthing' || vessel.phase === 'working')
    ) {
      vessel.phase = 'departing';
      vessel.berthSlotId = null;
      vessel.phaseStartedAtSec = simClockSec;
      vessel.phaseDurationSec = DEPARTING_DURATION_SEC;
    }
  }
}

/**
 * Activates priority handling on an eligible vessel (+25% payout & 1.5x working speed).
 */
export function prioritizeVessel(
  state: GameState,
  vesselId: string,
): { ok: boolean; error?: string } {
  const port = state.ports.nordhafen;
  const vessel = port.vessels[vesselId];
  if (!vessel) {
    return { ok: false, error: 'Vessel not found' };
  }
  if (vessel.phase === 'departing') {
    return { ok: false, error: 'Vessel is already departing' };
  }
  if (vessel.priority) {
    return { ok: false, error: 'Vessel is already prioritized' };
  }

  vessel.priority = true;

  if (vessel.phase === 'working') {
    const elapsed = Math.max(0, state.simClockSec - vessel.phaseStartedAtSec);
    const remaining = Math.max(0, vessel.phaseDurationSec - elapsed);
    const acceleratedRemaining = remaining / 1.5;
    vessel.phaseDurationSec = Math.max(elapsed + 1, elapsed + acceleratedRemaining);
  }

  return { ok: true };
}

/**
 * Deterministically advances all vessel phases, assigns berths/anchorage buoys,
 * settles payouts on departure, and spawns incoming traffic up to `MAX_ACTIVE_VESSELS`.
 */
export function stepVessels(state: GameState, dtSec: number): VesselStepResult {
  const port = state.ports.nordhafen;
  const now = state.simClockSec;
  const events: SimEvent[] = [];
  let deliveredCargoUnits = 0;

  const activeBerthSlotIds = new Set(getActiveBerthSlots(port).map((s) => s.id));
  const vessels = Object.values(port.vessels).sort((a, b) => a.id.localeCompare(b.id));

  // 1. Advance existing vessels through their 5-phase lifecycle
  for (const vessel of vessels) {
    // Safety guard if a berth building was disabled or removed
    if (
      vessel.berthSlotId !== null &&
      (vessel.phase === 'berthing' || vessel.phase === 'working') &&
      !activeBerthSlotIds.has(vessel.berthSlotId)
    ) {
      vessel.phase = 'departing';
      vessel.berthSlotId = null;
      vessel.phaseStartedAtSec = now;
      vessel.phaseDurationSec = DEPARTING_DURATION_SEC;
      continue;
    }

    const elapsed = now - vessel.phaseStartedAtSec;

    if (vessel.phase === 'approaching') {
      if (elapsed >= vessel.phaseDurationSec) {
        const freeBerth = findFreeBerthSlot(port);
        if (freeBerth) {
          vessel.phase = 'berthing';
          vessel.berthSlotId = freeBerth.id;
          vessel.laneIndex = freeBerth.berthBayIndex ?? 0;
          vessel.phaseStartedAtSec = now;
          vessel.phaseDurationSec = BERTHING_DURATION_SEC;
        } else {
          const freeBuoy = findFreeAnchorageBuoy(port);
          if (freeBuoy !== null) {
            vessel.phase = 'anchored';
            vessel.berthSlotId = null;
            vessel.laneIndex = freeBuoy;
            vessel.phaseStartedAtSec = now;
            vessel.phaseDurationSec = ANCHOR_MAX_WAIT_SEC;
          } else {
            // All berths & anchorage buoys full: turn away cleanly without deadlock
            vessel.phase = 'departing';
            vessel.berthSlotId = null;
            vessel.laneIndex = 0;
            vessel.phaseStartedAtSec = now;
            vessel.phaseDurationSec = DEPARTING_DURATION_SEC;
          }
        }
      }
    } else if (vessel.phase === 'berthing') {
      if (elapsed >= vessel.phaseDurationSec) {
        vessel.phase = 'working';
        vessel.phaseStartedAtSec = now;
        vessel.phaseDurationSec = computeVesselWorkDurationSec(
          vessel.classId,
          port,
          vessel.priority,
        );
      }
    } else if (vessel.phase === 'working') {
      if (elapsed >= vessel.phaseDurationSec) {
        const settledSlotId = vessel.berthSlotId;
        const payout =
          Math.round(vessel.payoutEstimate * (vessel.priority ? 1.25 : 1.0) * 100) / 100;

        state.cash += payout;
        state.lifetimeRevenue += payout;
        port.totalVesselsServiced += 1;
        port.totalUnitsHandled += vessel.cargoUnits;
        deliveredCargoUnits += vessel.cargoUnits;

        events.push({
          type: 'VESSEL_SETTLED',
          vesselId: vessel.id,
          payout,
          slotId: settledSlotId,
        });

        // Release berth immediately while retaining laneIndex for clean berthExitArcs[laneIndex]
        vessel.phase = 'departing';
        vessel.berthSlotId = null;
        vessel.phaseStartedAtSec = now;
        vessel.phaseDurationSec = DEPARTING_DURATION_SEC;
      }
    } else if (vessel.phase === 'departing') {
      if (elapsed >= vessel.phaseDurationSec) {
        delete port.vessels[vessel.id];
      }
    }
  }

  // 2. Promote anchored vessels into newly freed berths (prioritized first, then FIFO)
  const anchored = Object.values(port.vessels)
    .filter((v) => v.phase === 'anchored')
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority ? -1 : 1;
      if (a.phaseStartedAtSec !== b.phaseStartedAtSec) {
        return a.phaseStartedAtSec - b.phaseStartedAtSec;
      }
      return a.id.localeCompare(b.id);
    });

  for (const vessel of anchored) {
    const freeBerth = findFreeBerthSlot(port);
    if (freeBerth) {
      vessel.phase = 'berthing';
      vessel.berthSlotId = freeBerth.id;
      vessel.laneIndex = freeBerth.berthBayIndex ?? 0;
      vessel.phaseStartedAtSec = now;
      vessel.phaseDurationSec = BERTHING_DURATION_SEC;
    } else if (now - vessel.phaseStartedAtSec >= vessel.phaseDurationSec) {
      // Max anchor timeout: depart cleanly to prevent deadlocks
      vessel.phase = 'departing';
      vessel.berthSlotId = null;
      vessel.laneIndex = Math.min(3, Math.max(0, vessel.laneIndex));
      vessel.phaseStartedAtSec = now;
      vessel.phaseDurationSec = DEPARTING_DURATION_SEC;
    }
  }

  // 3. Deterministic traffic spawner bound to active berths
  const activeBerths = getActiveBerthSlots(port).length;
  const currentVessels = Object.keys(port.vessels).length;
  const targetMaxVessels = Math.min(MAX_ACTIVE_VESSELS, Math.max(2, activeBerths * 2));

  if (activeBerths > 0 && currentVessels < targetMaxVessels) {
    const approachingCount = Object.values(port.vessels).filter(
      (v) => v.phase === 'approaching',
    ).length;

    // Avoid bunching on the single inbound lane
    if (approachingCount < Math.min(2, activeBerths)) {
      const meanIntervalSec = Math.max(5, 16 / Math.max(1, activeBerths * 0.85));
      const spawnChance = Math.min(0.65, dtSec / meanIntervalSec);
      if (currentVessels === 0 || nextRandom(state) < spawnChance) {
        spawnVessel(state);
      }
    }
  }

  return { events, deliveredCargoUnits };
}

/**
 * Re-seeds harbor vessels cleanly onto `state.simClockSec` after an offline time jump
 * so 3D splines never see stale timestamps from hours earlier.
 */
export function reseedVesselsForOffline(state: GameState): void {
  const port = state.ports.nordhafen;
  port.vessels = {};

  const activeBerths = getActiveBerthSlots(port);
  if (activeBerths.length === 0) return;

  const workingCount = Math.min(activeBerths.length, 2);
  for (let i = 0; i < workingCount; i++) {
    const slot = activeBerths[i];
    if (!slot) continue;
    const vessel = spawnVessel(state);
    vessel.phase = 'working';
    vessel.berthSlotId = slot.id;
    vessel.laneIndex = slot.berthBayIndex ?? i;
    vessel.phaseDurationSec = computeVesselWorkDurationSec(vessel.classId, port, false);
    const progress = 0.25 + 0.45 * nextRandom(state);
    vessel.phaseStartedAtSec = state.simClockSec - vessel.phaseDurationSec * progress;
  }

  if (Object.keys(port.vessels).length < MAX_ACTIVE_VESSELS) {
    const approaching = spawnVessel(state);
    approaching.phase = 'approaching';
    approaching.phaseDurationSec = APPROACH_DURATION_SEC;
    approaching.phaseStartedAtSec = state.simClockSec - APPROACH_DURATION_SEC * 0.3;
  }
}
