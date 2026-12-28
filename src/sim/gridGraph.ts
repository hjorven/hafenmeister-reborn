import { STAGE1_BUILDINGS } from '../data/buildings';
import { NORDHAFEN_SLOT_MAP, NORDHAFEN_STAGE1_SLOTS, type HarborSlotDef } from '../data/nordhafen';
import type { BuildingInstance, PortState } from '../types/state';

/** Maximum adjacency synergy bonus any single building may receive (+36%). */
export const MAX_SYNERGY_BONUS = 0.36;

export interface AffectedSynergyPartner {
  buildingId: string;
  slotId: string;
  defId: string;
  bonusDelta: number;
}

export interface PlacementSynergyPreview {
  slotId: string;
  defId: string;
  haulEfficiency: number;
  synergyBonus: number;
  partnerBuildingIds: string[];
  partnerSlotIds: string[];
  affectedPartners: AffectedSynergyPartner[];
}

function buildSlotLookup(port: PortState): Map<string, BuildingInstance> {
  const bySlot = new Map<string, BuildingInstance>();
  for (const building of Object.values(port.buildings)) {
    bySlot.set(building.slotId, building);
  }
  return bySlot;
}

/**
 * Recomputes `haulEfficiency`, `synergyBonus`, and `synergyPartners` for every
 * building placed in `port`.
 * Only enabled neighboring buildings contribute synergy, and total synergy per
 * building is capped at `MAX_SYNERGY_BONUS` (+36%).
 */
export function recomputeGridBonuses(port: PortState): void {
  const bySlot = buildSlotLookup(port);

  for (const building of Object.values(port.buildings)) {
    const slot = NORDHAFEN_SLOT_MAP[building.slotId];
    const def = STAGE1_BUILDINGS[building.defId];

    building.haulEfficiency = slot ? slot.haulEfficiency : 1.0;

    if (!slot || !def) {
      building.synergyBonus = 0;
      building.synergyPartners = [];
      continue;
    }

    let rawBonus = 0;
    const partners: string[] = [];

    for (const adjSlotId of slot.adjacentSlots) {
      const neighbor = bySlot.get(adjSlotId);
      if (!neighbor || !neighbor.enabled) continue;
      if (def.synergyTargets.includes(neighbor.defId)) {
        rawBonus += def.synergyBonusPct;
        partners.push(neighbor.id);
      }
    }

    partners.sort();
    building.synergyBonus = Math.min(MAX_SYNERGY_BONUS, Math.round(rawBonus * 10000) / 10000);
    building.synergyPartners = partners;
  }
}

/**
 * Computes a read-only synergy preview for placing `defId` onto `slotId`.
 * Used by the Construction UI and 3D ghost synergy arcs without mutating state.
 */
export function previewPlacementSynergy(
  port: PortState,
  defId: string,
  slotId: string,
): PlacementSynergyPreview {
  const slot = NORDHAFEN_SLOT_MAP[slotId];
  const def = STAGE1_BUILDINGS[defId];

  if (!slot || !def) {
    return {
      slotId,
      defId,
      haulEfficiency: 1.0,
      synergyBonus: 0,
      partnerBuildingIds: [],
      partnerSlotIds: [],
      affectedPartners: [],
    };
  }

  const bySlot = buildSlotLookup(port);
  let rawBonus = 0;
  const partnerBuildingIds: string[] = [];
  const partnerSlotIds: string[] = [];
  const affectedPartners: AffectedSynergyPartner[] = [];

  for (const adjSlotId of slot.adjacentSlots) {
    const neighbor = bySlot.get(adjSlotId);
    if (!neighbor || !neighbor.enabled) continue;

    if (def.synergyTargets.includes(neighbor.defId)) {
      rawBonus += def.synergyBonusPct;
      partnerBuildingIds.push(neighbor.id);
      partnerSlotIds.push(neighbor.slotId);
    }

    const neighborDef = STAGE1_BUILDINGS[neighbor.defId];
    if (neighborDef && neighborDef.synergyTargets.includes(defId)) {
      const nextBonus = Math.min(MAX_SYNERGY_BONUS, neighbor.synergyBonus + neighborDef.synergyBonusPct);
      const delta = Math.max(0, Math.round((nextBonus - neighbor.synergyBonus) * 10000) / 10000);
      if (delta > 0) {
        affectedPartners.push({
          buildingId: neighbor.id,
          slotId: neighbor.slotId,
          defId: neighbor.defId,
          bonusDelta: delta,
        });
      }
    }
  }

  return {
    slotId,
    defId,
    haulEfficiency: slot.haulEfficiency,
    synergyBonus: Math.min(MAX_SYNERGY_BONUS, Math.round(rawBonus * 10000) / 10000),
    partnerBuildingIds,
    partnerSlotIds,
    affectedPartners,
  };
}

/** Returns true if a building is currently occupying `slotId`. */
export function isSlotOccupied(port: PortState, slotId: string): boolean {
  for (const building of Object.values(port.buildings)) {
    if (building.slotId === slotId) return true;
  }
  return false;
}

/** Returns all empty harbor slots compatible with `defId`'s required zone. */
export function getAvailableSlotsForBuilding(port: PortState, defId: string): HarborSlotDef[] {
  const def = STAGE1_BUILDINGS[defId];
  if (!def) return [];
  const occupied = new Set(Object.values(port.buildings).map((b) => b.slotId));
  return NORDHAFEN_STAGE1_SLOTS.filter((slot) => slot.zone === def.zone && !occupied.has(slot.id));
}
