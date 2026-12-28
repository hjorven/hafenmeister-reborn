import type { CSSProperties } from 'react';
import type { GameState, VesselEntity } from '../../types/state';
import { formatEur, translate } from '../../i18n';
import { CloseIcon, FocusIcon } from '../components/Icons';
import shellStyles from '../styles/shell.module.css';
import styles from '../styles/panels.module.css';

interface VesselInspectorProps {
  state: GameState;
  vessel: VesselEntity;
  highlightPrioritize?: boolean;
  onPrioritize: (vesselId: string) => void;
  onFollow: (vesselId: string) => void;
  onClose: () => void;
}

export function VesselInspector({
  state,
  vessel,
  highlightPrioritize = false,
  onPrioritize,
  onFollow,
  onClose,
}: VesselInspectorProps) {
  const locale = state.settings.locale;
  const elapsed = Math.max(0, state.simClockSec - vessel.phaseStartedAtSec);
  const duration = Math.max(1, vessel.phaseDurationSec);
  const progress = Math.min(1, elapsed / duration);
  const canPrioritize = !vessel.priority && vessel.phase !== 'departing';

  return (
    <section className={shellStyles.inspectorCard} aria-label={vessel.name}>
      <div className={shellStyles.inspectorTopBar}>
        <div className={shellStyles.inspectorTitleRow}>
          <h2 className={shellStyles.inspectorTitle}>{vessel.name}</h2>
          <span className={`${styles.badge} ${styles.badgeNeutral}`}>
            {translate(locale, `vessel.class.${vessel.classId}`)}
          </span>
        </div>
        <button
          type="button"
          className={shellStyles.closeCircle}
          onClick={onClose}
          aria-label={translate(locale, 'nav.closePanel')}
        >
          <CloseIcon size={16} />
        </button>
      </div>

      {/* Live Progress Bar + Reward */}
      <div>
        <div className={styles.rowBetween}>
          <span className={styles.cardSubtitle}>
            {translate(locale, `vessel.phase.${vessel.phase}`)}
            {vessel.berthSlotId ? ` · ${translate(locale, `slot.${vessel.berthSlotId}`)}` : ''}
          </span>
          <span className={`${styles.badge} ${styles.badgeGold}`}>
            +{formatEur(vessel.payoutEstimate, locale)}
          </span>
        </div>
        <div className={styles.progressTrack} aria-hidden="true">
          <div
            className={`${styles.progressFill} ${vessel.priority ? styles.progressFillGold : ''}`}
            style={{ '--pct': progress } as CSSProperties}
          />
        </div>
      </div>

      {/* ONE Big Emerald Prioritize CTA + Compact Follow Button */}
      <div className={styles.btnRow}>
        <button
          type="button"
          className={`${styles.btnPrimary} ${styles.btnGrow} ${
            highlightPrioritize && canPrioritize ? shellStyles.tutorialHighlight : ''
          }`}
          disabled={!canPrioritize}
          onClick={() => onPrioritize(vessel.id)}
        >
          {vessel.priority
            ? translate(locale, 'inspector.vessel.prioritized')
            : translate(locale, 'inspector.vessel.prioritize')}
        </button>

        <button type="button" className={styles.btnSecondary} onClick={() => onFollow(vessel.id)}>
          <FocusIcon size={16} />
          {translate(locale, 'inspector.vessel.follow')}
        </button>
      </div>
    </section>
  );
}
