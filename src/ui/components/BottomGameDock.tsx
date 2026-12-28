import type { GameViewId, Locale } from '../../types/state';
import { translate } from '../../i18n';
import {
  BuildIcon,
  EconomyIcon,
  LogisticsIcon,
  StaffIcon,
  TrophyIcon,
} from './Icons';
import styles from '../styles/shell.module.css';

export type TutorialUiStep = 0 | 1 | 2 | 3 | 4 | 5;

interface BottomGameDockProps {
  locale: Locale;
  activeView: GameViewId;
  tutorialStep: TutorialUiStep;
  hasContractOffer: boolean;
  hasStage2Ready: boolean;
  onSelectView: (view: GameViewId) => void;
}

const ALL_DOCK_ITEMS: { id: GameViewId; Icon: typeof BuildIcon; unlockAtStep: number }[] = [
  { id: 'construction', Icon: BuildIcon, unlockAtStep: 2 },
  { id: 'management', Icon: StaffIcon, unlockAtStep: 4 },
  { id: 'economy', Icon: EconomyIcon, unlockAtStep: 5 },
  { id: 'logistics', Icon: LogisticsIcon, unlockAtStep: 5 },
  { id: 'world', Icon: TrophyIcon, unlockAtStep: 5 },
];

export function BottomGameDock({
  locale,
  activeView,
  tutorialStep,
  hasContractOffer,
  hasStage2Ready,
  onSelectView,
}: BottomGameDockProps) {
  // Progressive Disclosure: Steps 0-1 hide bottom dock so the player sees ONLY the 3D harbor + Tutorial!
  const visibleItems = ALL_DOCK_ITEMS.filter((item) => tutorialStep >= item.unlockAtStep);
  if (visibleItems.length === 0) return null;

  return (
    <div className={styles.bottomDockWrap}>
      <nav className={styles.bottomDock} aria-label="Harbor actions">
        {visibleItems.map(({ id, Icon }) => {
          const active = activeView === id;
          const shouldPulse =
            (tutorialStep === 2 && id === 'construction' && activeView !== 'construction') ||
            (tutorialStep === 4 && id === 'management' && activeView !== 'management');
          const showBadge =
            tutorialStep >= 5 &&
            ((id === 'economy' && hasContractOffer) || (id === 'world' && hasStage2Ready));

          return (
            <button
              key={id}
              type="button"
              className={`${styles.dockBtn} ${active ? styles.dockBtnActive : ''} ${
                shouldPulse ? styles.tutorialHighlight : ''
              }`}
              onClick={() => onSelectView(active ? 'harbor' : id)}
              aria-pressed={active}
            >
              <Icon size={20} />
              <span>{translate(locale, `nav.${id}`)}</span>
              {showBadge && <span className={styles.dockBadgeDot} aria-hidden="true" />}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
