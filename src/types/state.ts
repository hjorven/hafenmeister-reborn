export type PortId = 'nordhafen' | 'fjordvik' | 'solviento' | 'deltastadt' | 'borealis';
export type StageId = 1 | 2 | 3 | 4 | 5 | 6;
export type ThroughputLink = 'approach' | 'quay' | 'yard' | 'hinterland';
export type ZoneType = 'WATER_BERTH' | 'QUAY_APRON' | 'LAND_YARD' | 'WATER_BASIN' | 'CORRIDOR';
export type VesselClassId = 'sailboat' | 'motor_yacht' | 'fishing_cutter';
export type VesselPhase = 'approaching' | 'anchored' | 'berthing' | 'working' | 'departing';
export type MarketIndexId = 'seafood' | 'general';
export type OpExZone = 'healthy' | 'warning' | 'critical';
export type ShiftPolicy = 'standard' | 'night_watch' | 'eco_shift';
export type ThemePreference = 'auto' | 'daylight' | 'night';
export type Locale = 'de' | 'en';
export type QualityPreset = 'auto' | 'eco' | 'balanced' | 'ultra';
export type GameViewId = 'harbor' | 'management' | 'economy' | 'logistics' | 'construction' | 'world';
export type BuyMode = 'x1' | 'x10' | 'next';

export interface BuildingInstance {
  id: string;
  defId: string;
  slotId: string;
  level: number;
  enabled: boolean;
  synergyBonus: number; // e.g., 0.18 for +18% from adjacent buildings
  synergyPartners: string[]; // building IDs contributing synergy
  haulEfficiency: number; // 0.85..1.15 based on slot distance
}

export interface VesselEntity {
  id: string;
  classId: VesselClassId;
  name: string;
  colorIndex: number;
  phase: VesselPhase;
  phaseStartedAtSec: number;
  phaseDurationSec: number;
  laneIndex: number; // 0..3 berth bay or anchorage buoy index
  berthSlotId: string | null;
  cargoUnits: number;
  payoutEstimate: number;
  priority: boolean; // Active player priority boost (+25% payout & faster turnaround)
}

export interface ContractState {
  id: string;
  templateId: string;
  titleKey: string;
  targetUnits: number;
  deliveredUnits: number;
  rewardCash: number;
  rewardRep: number;
  expiresAtSec: number;
  acceptedAtSec: number | null;
  status: 'offered' | 'active' | 'completed' | 'expired';
}

export interface ManagerState {
  id: string;
  hired: boolean;
  level: number;
  assignedSlotId: string | null;
  skillActiveUntilSec: number;
  skillCooldownUntilSec: number;
}

export interface MarketMetric {
  current: number; // 0.72..1.45 multiplier
  trend: -1 | 0 | 1;
  history: number[]; // up to 24 samples
}

export interface LedgerSnapshot {
  grossPerMin: number;
  cargoPerMin: number;
  berthPerMin: number;
  storagePerMin: number;
  processingPerMin: number;
  servicesPerMin: number;
  contractsPerMin: number;
  opexPerMin: number;
  maintOpexPerMin: number;
  staffOpexPerMin: number;
  managerOpexPerMin: number;
  utilOpexPerMin: number;
  netPerMin: number;
  opexRatio: number; // 0..0.85
  opexZone: OpExZone;
  furloughActive: boolean;
}

export interface PortRates {
  links: Record<ThroughputLink, number>; // TU/min per link
  effectiveThroughput: number; // TU/min after soft-buffer
  balanceRatio: number; // 0..1
  bottleneckLink: ThroughputLink;
  utilization: Record<ThroughputLink, number>; // 0..1 visual load
}

export interface PortState {
  id: PortId;
  stage: StageId;
  shiftPolicy: ShiftPolicy;
  reputation: number; // 1.0..5.0
  buildings: Record<string, BuildingInstance>;
  nextBuildingSeq: number;
  vessels: Record<string, VesselEntity>;
  nextVesselSeq: number;
  yardStoredUnits: number;
  yardCapacityUnits: number;
  totalVesselsServiced: number;
  totalUnitsHandled: number;
  rates: PortRates;
  ledger: LedgerSnapshot;
  revenueHistory: number[]; // rolling 24 samples of netPerMin
  opexHistory: number[]; // rolling 24 samples of opexPerMin
  contracts: ContractState[];
  nextContractSeq: number;
  processingUnlocked: boolean;
  lastBridgeGrantSec: number;
  stage2ReadyNotified: boolean;
}

export interface OnboardingState {
  step: 0 | 1 | 2 | 3 | 4 | 5; // 5 = completed
  dockedFirstPriority: boolean;
  upgradedFirstBuilding: boolean;
  builtSecondBuilding: boolean;
  hiredFirstManager: boolean;
}

export interface UserSettings {
  locale: Locale;
  theme: ThemePreference;
  quality: QualityPreset;
  reducedMotion: boolean;
  colorblindMode: 'standard' | 'high_contrast';
  soundEnabled: boolean;
  ambientVolume: number; // 0..1
  sfxVolume: number; // 0..1
}

export interface OfflineSummary {
  elapsedSec: number;
  cappedSec: number;
  capSec: number;
  efficiency: number;
  grossEarned: number;
  opexPaid: number;
  netEarned: number;
  vesselsHandled: number;
  topBottleneck: ThroughputLink;
  furloughTriggered: boolean;
}

export interface GameState {
  schemaVersion: number;
  seed: number;
  rngState: number;
  simClockSec: number;
  dayTimeSec: number; // 0..720 (12-minute diurnal cycle)
  speed: 0 | 1 | 2 | 4;
  cash: number;
  lifetimeRevenue: number;
  charterShares: number;
  activePortId: PortId;
  ports: Record<'nordhafen', PortState>;
  markets: Record<MarketIndexId, MarketMetric>;
  managers: Record<string, ManagerState>;
  onboarding: OnboardingState;
  settings: UserSettings;
  telemetry: {
    lastSavedUtcMs: number;
    highWaterUtcMs: number;
    totalPlayTimeSec: number;
  };
}

export interface SaveEnvelope {
  format: 'hafenmeister-reborn';
  envelopeVersion: number;
  savedAtIso: string;
  appVersion: string;
  state: GameState;
}
