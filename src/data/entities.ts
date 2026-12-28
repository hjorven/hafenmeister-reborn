import type { MarketIndexId, ThroughputLink, VesselClassId } from '../types/state';

export interface VesselClassDef {
  id: VesselClassId;
  visualLengthM: number;
  baseCargoUnits: number;
  baseWorkDurationSec: number;
  basePayoutFactor: number;
  hullPalette: string[];
}

export const STAGE1_VESSELS: Record<VesselClassId, VesselClassDef> = {
  sailboat: {
    id: 'sailboat',
    visualLengthM: 7.5,
    baseCargoUnits: 4,
    baseWorkDurationSec: 18,
    basePayoutFactor: 1.0,
    hullPalette: ['#1B4965', '#2A6F97', '#C8553D', '#2D6A4F'],
  },
  motor_yacht: {
    id: 'motor_yacht',
    visualLengthM: 10.5,
    baseCargoUnits: 7,
    baseWorkDurationSec: 22,
    basePayoutFactor: 1.35,
    hullPalette: ['#F4F6F8', '#E9EEF2', '#DCE6F0', '#F8F4EC'],
  },
  fishing_cutter: {
    id: 'fishing_cutter',
    visualLengthM: 9.5,
    baseCargoUnits: 9,
    baseWorkDurationSec: 20,
    basePayoutFactor: 1.25,
    hullPalette: ['#24527A', '#B84A39', '#386641', '#C47D2B'],
  },
};

export const VESSEL_NAMES = [
  'Nordstern',
  'Seemöwe',
  'Alsterwind',
  'Küstengold',
  'Wellenreiter',
  'Hanseblick',
  'Freia',
  'Ostseewind',
  'Luv & Lee',
  'Klabautermann',
  'Fjordlicht',
  'Sturmvogel',
  'Briese',
  'Morgenrot',
  'Tideglück',
  'Möwenschrei',
];

export interface ManagerDef {
  id: string;
  stage: 1;
  hireCost: number;
  upgradeBaseCost: number;
  upgradeCostRatio: number;
  retainerFactor: number; // fraction of base OpEx
  passiveLink: ThroughputLink;
  passiveBonusBase: number; // e.g., 0.15 = +15% at Lv 1
  passiveBonusPerLevel: number; // +5% per extra level
  offlineEffBonus: number; // e.g., 0.08 = +8% offline efficiency
  skillDurationSec: number;
  skillCooldownSec: number;
  skillThroughputMult: number; // active boost multiplier
  portraitAccent: string;
}

export const STAGE1_MANAGERS: Record<string, ManagerDef> = {
  lukas_weber: {
    id: 'lukas_weber',
    stage: 1,
    hireCost: 650,
    upgradeBaseCost: 520,
    upgradeCostRatio: 1.45,
    retainerFactor: 0.018,
    passiveLink: 'quay',
    passiveBonusBase: 0.15,
    passiveBonusPerLevel: 0.05,
    offlineEffBonus: 0.05,
    skillDurationSec: 45,
    skillCooldownSec: 180,
    skillThroughputMult: 1.45,
    portraitAccent: '#165B8C',
  },
  klara_brandt: {
    id: 'klara_brandt',
    stage: 1,
    hireCost: 2400,
    upgradeBaseCost: 1600,
    upgradeCostRatio: 1.48,
    retainerFactor: 0.02,
    passiveLink: 'approach',
    passiveBonusBase: 0.18,
    passiveBonusPerLevel: 0.06,
    offlineEffBonus: 0.1,
    skillDurationSec: 60,
    skillCooldownSec: 240,
    skillThroughputMult: 1.5,
    portraitAccent: '#B58428',
  },
};

export const STAGE1_MANAGER_LIST: ManagerDef[] = Object.values(STAGE1_MANAGERS);

export interface MarketDef {
  id: MarketIndexId;
  periodSec: number;
  amplitude: number;
  phaseRad: number;
}

export const STAGE1_MARKETS: Record<MarketIndexId, MarketDef> = {
  seafood: {
    id: 'seafood',
    periodSec: 3 * 3600, // 3h wave
    amplitude: 0.18,
    phaseRad: 0.4,
  },
  general: {
    id: 'general',
    periodSec: 6 * 3600, // 6h wave
    amplitude: 0.2,
    phaseRad: 2.1,
  },
};

export interface ContractTemplate {
  id: string;
  titleKey: string;
  targetUnits: number;
  durationSec: number;
  rewardCash: number;
  rewardRep: number;
}

export const STAGE1_CONTRACT_TEMPLATES: ContractTemplate[] = [
  {
    id: 'fresh_catch_rush',
    titleKey: 'contract.freshCatch',
    targetUnits: 45,
    durationSec: 240,
    rewardCash: 480,
    rewardRep: 0.12,
  },
  {
    id: 'weekend_regatta',
    titleKey: 'contract.weekendRegatta',
    targetUnits: 75,
    durationSec: 360,
    rewardCash: 890,
    rewardRep: 0.18,
  },
  {
    id: 'charter_refuel',
    titleKey: 'contract.charterRefuel',
    targetUnits: 120,
    durationSec: 480,
    rewardCash: 1650,
    rewardRep: 0.24,
  },
];
