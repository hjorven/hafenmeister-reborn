import type { ThroughputLink, ZoneType } from '../types/state';

export interface BuildingDef {
  id: string;
  stage: 1;
  link: ThroughputLink;
  zone: ZoneType;
  maxCount: number;
  baseBuildCost: number;
  baseUpgradeCost: number;
  costRatio: number; // exponential curve r_s
  baseCapacity: number; // TU/min at Lv 1
  yardStorageBonus: number; // extra yard buffer units
  synergyTargets: string[]; // defIds that grant synergy when adjacent
  synergyBonusPct: number; // e.g. 0.18 = +18%
  accentHex: string;
  canDemolish: boolean;
}

export const MILESTONE_LEVELS = [10, 25, 50, 75, 100] as const;

export const MILESTONE_MULTIPLIERS: Record<number, number> = {
  10: 1.5,
  25: 1.75,
  50: 2.0,
  75: 2.0,
  100: 2.5,
};

export function getMilestoneMultiplier(level: number): number {
  let mult = 1;
  for (const ml of MILESTONE_LEVELS) {
    if (level >= ml) {
      mult *= MILESTONE_MULTIPLIERS[ml] ?? 1;
    }
  }
  return mult;
}

export function getNextMilestoneLevel(level: number): number {
  for (const ml of MILESTONE_LEVELS) {
    if (level < ml) return ml;
  }
  return level + 10;
}

export function getVisualTier(level: number): 1 | 2 | 3 {
  if (level >= 25) return 3;
  if (level >= 10) return 2;
  return 1;
}

export const STAGE1_BUILDINGS: Record<string, BuildingDef> = {
  marina_beacons: {
    id: 'marina_beacons',
    stage: 1,
    link: 'approach',
    zone: 'WATER_BASIN',
    maxCount: 1,
    baseBuildCost: 0,
    baseUpgradeCost: 130,
    costRatio: 1.18,
    baseCapacity: 6.5,
    yardStorageBonus: 0,
    synergyTargets: ['harbormaster_office'],
    synergyBonusPct: 0.16,
    accentHex: '#F2B705',
    canDemolish: false,
  },
  harbormaster_office: {
    id: 'harbormaster_office',
    stage: 1,
    link: 'approach',
    zone: 'LAND_YARD',
    maxCount: 1,
    baseBuildCost: 420,
    baseUpgradeCost: 175,
    costRatio: 1.18,
    baseCapacity: 5.5,
    yardStorageBonus: 10,
    synergyTargets: ['marina_beacons', 'seaside_bistro', 'timber_pier'],
    synergyBonusPct: 0.15,
    accentHex: '#B85D43',
    canDemolish: false,
  },
  timber_pier: {
    id: 'timber_pier',
    stage: 1,
    link: 'quay',
    zone: 'WATER_BERTH',
    maxCount: 3,
    baseBuildCost: 340,
    baseUpgradeCost: 145,
    costRatio: 1.18,
    baseCapacity: 5.5,
    yardStorageBonus: 0,
    synergyTargets: ['fuel_pontoon', 'seaside_bistro', 'seafood_shed'],
    synergyBonusPct: 0.15,
    accentHex: '#8C6F52',
    canDemolish: true,
  },
  fuel_pontoon: {
    id: 'fuel_pontoon',
    stage: 1,
    link: 'quay',
    zone: 'WATER_BERTH',
    maxCount: 1,
    baseBuildCost: 580,
    baseUpgradeCost: 190,
    costRatio: 1.185,
    baseCapacity: 6.0,
    yardStorageBonus: 0,
    synergyTargets: ['timber_pier', 'chandlery_workshop'],
    synergyBonusPct: 0.18,
    accentHex: '#E86A17',
    canDemolish: true,
  },
  seafood_shed: {
    id: 'seafood_shed',
    stage: 1,
    link: 'yard',
    zone: 'LAND_YARD',
    maxCount: 2,
    baseBuildCost: 390,
    baseUpgradeCost: 150,
    costRatio: 1.18,
    baseCapacity: 6.0,
    yardStorageBonus: 35,
    synergyTargets: ['timber_pier', 'coastal_gate'],
    synergyBonusPct: 0.18,
    accentHex: '#00A8C6',
    canDemolish: true,
  },
  seaside_bistro: {
    id: 'seaside_bistro',
    stage: 1,
    link: 'yard',
    zone: 'LAND_YARD',
    maxCount: 2,
    baseBuildCost: 480,
    baseUpgradeCost: 165,
    costRatio: 1.18,
    baseCapacity: 5.2,
    yardStorageBonus: 20,
    synergyTargets: ['timber_pier', 'harbormaster_office', 'marina_parking'],
    synergyBonusPct: 0.2,
    accentHex: '#D93829',
    canDemolish: true,
  },
  chandlery_workshop: {
    id: 'chandlery_workshop',
    stage: 1,
    link: 'yard',
    zone: 'LAND_YARD',
    maxCount: 1,
    baseBuildCost: 760,
    baseUpgradeCost: 210,
    costRatio: 1.185,
    baseCapacity: 6.2,
    yardStorageBonus: 30,
    synergyTargets: ['fuel_pontoon', 'timber_pier'],
    synergyBonusPct: 0.16,
    accentHex: '#1F5E9C',
    canDemolish: true,
  },
  coastal_gate: {
    id: 'coastal_gate',
    stage: 1,
    link: 'hinterland',
    zone: 'CORRIDOR',
    maxCount: 1,
    baseBuildCost: 0,
    baseUpgradeCost: 140,
    costRatio: 1.18,
    baseCapacity: 6.0,
    yardStorageBonus: 0,
    synergyTargets: ['seafood_shed', 'marina_parking'],
    synergyBonusPct: 0.14,
    accentHex: '#2FA37C',
    canDemolish: false,
  },
  marina_parking: {
    id: 'marina_parking',
    stage: 1,
    link: 'hinterland',
    zone: 'CORRIDOR',
    maxCount: 1,
    baseBuildCost: 520,
    baseUpgradeCost: 175,
    costRatio: 1.18,
    baseCapacity: 6.2,
    yardStorageBonus: 0,
    synergyTargets: ['seaside_bistro', 'coastal_gate'],
    synergyBonusPct: 0.18,
    accentHex: '#165B8C',
    canDemolish: true,
  },
};

export const STAGE1_BUILDING_LIST: BuildingDef[] = Object.values(STAGE1_BUILDINGS);

export const STAGE1_CONSTANTS = {
  startingCash: 550,
  baseTariffEurPerTu: 12.5,
  processingUnlockCost: 1400,
  processingUplift: 0.22,
  processingEnergyRate: 0.30,
  stage2CharterCash: 8500,
  stage2CharterRep: 1.85,
  offlineBaseCapSec: 4 * 3600, // 4 hours
  offlineBaseEfficiency: 0.45,
  bridgeGrantCooldownSec: 3600,
};
