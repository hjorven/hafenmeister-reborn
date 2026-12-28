import { STAGE1_MANAGERS } from '../../data/entities';
import type { GameState } from '../../types/state';
import { formatEur, translate } from '../../i18n';
import type { TutorialUiStep } from './BottomGameDock';
import shellStyles from '../styles/shell.module.css';
import panelStyles from '../styles/panels.module.css';

interface TutorialOverlayProps {
  state: GameState;
  step: TutorialUiStep;
  dockVisible: boolean;
  inspectorOrBuildOpen: boolean;
  onSelectFirstBoat: () => void;
  onSelectTimberPier: () => void;
  onOpenBuild: () => void;
  onConfirmCameraTip: () => void;
  onOpenStaff: () => void;
  onSkipTutorial: () => void;
}

const TOTAL_STEPS = 5;

export function TutorialOverlay({
  state,
  step,
  dockVisible,
  inspectorOrBuildOpen,
  onSelectFirstBoat,
  onSelectTimberPier,
  onOpenBuild,
  onConfirmCameraTip,
  onOpenStaff,
  onSkipTutorial,
}: TutorialOverlayProps) {
  if (step >= 5) return null;

  const locale = state.settings.locale;
  const lukasCost = STAGE1_MANAGERS.lukas_weber?.hireCost ?? 650;

  // Move guide card cleanly to top when an inspector or Build Strip is open at the bottom so nothing overlaps!
  const anchorClass = inspectorOrBuildOpen
    ? `${shellStyles.tutorialAnchor} ${shellStyles.tutorialAnchorTop}`
    : dockVisible
      ? `${shellStyles.tutorialAnchor} ${shellStyles.tutorialAnchorAboveDock}`
      : shellStyles.tutorialAnchor;

  const title = translate(locale, `tutorial.step${step}.title`);
  const body =
    step === 4
      ? translate(locale, 'tutorial.step4.body', {
          cash: formatEur(state.cash, locale),
          cost: formatEur(lukasCost, locale),
        })
      : translate(locale, `tutorial.step${step}.body`);

  return (
    <aside className={anchorClass} aria-label={title}>
      <div className={shellStyles.tutorialCard}>
        <div className={shellStyles.tutorialHeader}>
          <div className={shellStyles.tutorialDots} aria-label={translate(locale, 'tutorial.stepLabel', { current: step + 1, total: TOTAL_STEPS })}>
            {Array.from({ length: TOTAL_STEPS }, (_, idx) => (
              <span
                key={idx}
                className={`${shellStyles.tutorialDot} ${
                  idx < step
                    ? shellStyles.tutorialDotDone
                    : idx === step
                      ? shellStyles.tutorialDotActive
                      : ''
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            className={shellStyles.tutorialSkipBtn}
            onClick={onSkipTutorial}
          >
            {translate(locale, 'tutorial.skip')}
          </button>
        </div>

        <h2 className={shellStyles.tutorialTitle}>{title}</h2>
        <p className={shellStyles.tutorialBody}>{body}</p>

        <div className={shellStyles.tutorialActions}>
          {step === 0 && (
            <button
              type="button"
              className={`${panelStyles.btnPrimary} ${panelStyles.btnGrow}`}
              onClick={onSelectFirstBoat}
            >
              {translate(locale, 'tutorial.step0.cta')}
            </button>
          )}
          {step === 1 && (
            <button
              type="button"
              className={`${panelStyles.btnPrimary} ${panelStyles.btnGrow}`}
              onClick={onSelectTimberPier}
            >
              {translate(locale, 'tutorial.step1.cta')}
            </button>
          )}
          {step === 2 && !inspectorOrBuildOpen && (
            <button
              type="button"
              className={`${panelStyles.btnPrimary} ${panelStyles.btnGrow}`}
              onClick={onOpenBuild}
            >
              {translate(locale, 'tutorial.step2.cta')}
            </button>
          )}
          {step === 3 && (
            <button
              type="button"
              className={`${panelStyles.btnPrimary} ${panelStyles.btnGrow}`}
              onClick={onConfirmCameraTip}
            >
              {translate(locale, 'tutorial.step3.cta')}
            </button>
          )}
          {step === 4 && (
            <>
              <button
                type="button"
                className={`${panelStyles.btnPrimary} ${panelStyles.btnGrow}`}
                onClick={onOpenStaff}
              >
                {translate(locale, 'tutorial.step4.cta')}
              </button>
              <button
                type="button"
                className={panelStyles.btnSecondary}
                onClick={onSkipTutorial}
              >
                {translate(locale, 'tutorial.step4.freePlay')}
              </button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
