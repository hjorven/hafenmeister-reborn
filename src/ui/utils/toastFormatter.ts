import type { SimEvent } from '../../types/commands';
import type { GameState, Locale } from '../../types/state';
import { formatDecimal, formatEur, translate } from '../../i18n';
import type { ToastItem } from '../components/ToastBanner';

let nextToastId = 1;

/** Convert a simulation event into a concise, single-banner localized toast notification. */
export function formatEventToast(
  event: SimEvent,
  locale: Locale,
  state: GameState,
): ToastItem | null {
  const port = state.ports.nordhafen;

  switch (event.type) {
    case 'BUILDING_BUILT':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.built', {
          name: translate(locale, `building.${event.defId}.name`),
        }),
        tone: 'gold',
      };
    case 'BUILDING_UPGRADED': {
      const building = port.buildings[event.buildingId];
      const name = building ? translate(locale, `building.${building.defId}.name`) : event.buildingId;
      return {
        id: nextToastId++,
        message: translate(locale, event.milestoneHit ? 'toast.milestone' : 'toast.upgraded', {
          name,
          level: event.newLevel,
        }),
        tone: event.milestoneHit ? 'gold' : 'info',
      };
    }
    case 'BUILDING_DEMOLISHED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.demolished', {
          refund: formatEur(event.refund, locale),
        }),
        tone: 'info',
      };
    case 'VESSEL_PRIORITIZED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.vesselPrioritized'),
        tone: 'gold',
      };
    case 'VESSEL_SETTLED':
      // Routine settlements are logged silently without spamming the HUD banner
      return null;
    case 'MANAGER_HIRED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.managerHired', {
          name: translate(locale, `mgmt.manager.${event.managerId}.name`),
        }),
        tone: 'gold',
      };
    case 'MANAGER_SKILL_ACTIVATED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.skillActivated', {
          name: translate(locale, `mgmt.manager.${event.managerId}.name`),
          sec: Math.round(event.durationSec),
        }),
        tone: 'gold',
      };
    case 'CONTRACT_COMPLETED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.contractCompleted', {
          cash: formatEur(event.rewardCash, locale),
          rep: formatDecimal(event.rewardRep, locale, 2),
        }),
        tone: 'gold',
      };
    case 'PROCESSING_UNLOCKED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.processingUnlocked'),
        tone: 'gold',
      };
    case 'STAGE2_READY':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.stage2Ready'),
        tone: 'gold',
      };
    case 'BOTTLENECK_ALERT':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.bottleneck', {
          link: translate(locale, `link.${event.link}`),
        }),
        tone: 'warning',
      };
    case 'BRIDGE_GRANT_CLAIMED':
      return {
        id: nextToastId++,
        message: translate(locale, 'toast.bridgeGrant', {
          amount: formatEur(event.amount, locale),
        }),
        tone: 'gold',
      };
    default:
      return null;
  }
}
