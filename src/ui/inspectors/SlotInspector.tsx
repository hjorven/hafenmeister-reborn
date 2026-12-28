import { NORDHAFEN_SLOT_MAP } from '../../data/nordhafen';
import type { Locale } from '../../types/state';
import { translate } from '../../i18n';
import { CloseIcon } from '../components/Icons';
import shellStyles from '../styles/shell.module.css';
import styles from '../styles/panels.module.css';

interface SlotInspectorProps {
  locale: Locale;
  slotId: string;
  onOpenBuild: () => void;
  onClose: () => void;
}

export function SlotInspector({ locale, slotId, onOpenBuild, onClose }: SlotInspectorProps) {
  const slot = NORDHAFEN_SLOT_MAP[slotId];
  if (!slot) return null;

  return (
    <section className={shellStyles.inspectorCard} aria-label={translate(locale, `slot.${slot.id}`)}>
      <div className={shellStyles.inspectorTopBar}>
        <div className={shellStyles.inspectorTitleRow}>
          <h2 className={shellStyles.inspectorTitle}>{translate(locale, `slot.${slot.id}`)}</h2>
          <span className={`${styles.badge} ${styles.badgeNeutral}`}>
            {translate(locale, `zone.${slot.zone}`)}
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
      <p className={styles.cardSubtitle}>{translate(locale, 'inspector.slot.emptyDesc')}</p>
      <button type="button" className={styles.btnPrimary} onClick={onOpenBuild}>
        {translate(locale, 'inspector.slot.openBuild')}
      </button>
    </section>
  );
}
