import type {
  BuyMode,
  Locale,
  QualityPreset,
  ShiftPolicy,
  ThemePreference,
  ThroughputLink,
} from './state';

export type SimCommand =
  | { type: 'BUILD_STRUCTURE'; defId: string; slotId: string }
  | { type: 'UPGRADE_BUILDING'; buildingId: string; mode: BuyMode }
  | { type: 'TOGGLE_BUILDING'; buildingId: string }
  | { type: 'DEMOLISH_BUILDING'; buildingId: string }
  | { type: 'UNLOCK_PROCESSING' }
  | { type: 'HIRE_MANAGER'; managerId: string }
  | { type: 'UPGRADE_MANAGER'; managerId: string }
  | { type: 'ACTIVATE_MANAGER_SKILL'; managerId: string }
  | { type: 'ACCEPT_CONTRACT'; contractId: string }
  | { type: 'PRIORITIZE_VESSEL'; vesselId: string }
  | { type: 'SET_SHIFT_POLICY'; policy: ShiftPolicy }
  | { type: 'SET_SPEED'; speed: 0 | 1 | 2 | 4 }
  | { type: 'CLAIM_BRIDGE_GRANT' }
  | { type: 'UPDATE_SETTINGS'; patch: Partial<{
      locale: Locale;
      theme: ThemePreference;
      quality: QualityPreset;
      reducedMotion: boolean;
      colorblindMode: 'standard' | 'high_contrast';
      soundEnabled: boolean;
      ambientVolume: number;
      sfxVolume: number;
    }> }
  | { type: 'SKIP_ONBOARDING' }
  | { type: 'RESET_NEW_GAME'; seed?: number };

export type SimEvent =
  | { type: 'BUILDING_BUILT'; buildingId: string; defId: string; slotId: string }
  | { type: 'BUILDING_UPGRADED'; buildingId: string; newLevel: number; milestoneHit: boolean }
  | { type: 'BUILDING_DEMOLISHED'; buildingId: string; slotId: string; refund: number }
  | { type: 'VESSEL_SETTLED'; vesselId: string; payout: number; slotId: string | null }
  | { type: 'VESSEL_PRIORITIZED'; vesselId: string }
  | { type: 'MANAGER_HIRED'; managerId: string }
  | { type: 'MANAGER_SKILL_ACTIVATED'; managerId: string; durationSec: number }
  | { type: 'CONTRACT_COMPLETED'; contractId: string; rewardCash: number; rewardRep: number }
  | { type: 'PROCESSING_UNLOCKED' }
  | { type: 'STAGE2_READY' }
  | { type: 'BOTTLENECK_ALERT'; link: ThroughputLink }
  | { type: 'BRIDGE_GRANT_CLAIMED'; amount: number };

export interface CommandResult {
  ok: boolean;
  error?: string;
  events: SimEvent[];
}
