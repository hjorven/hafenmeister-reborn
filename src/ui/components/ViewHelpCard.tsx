import type { Locale } from '../../types/state';
import { translate, type I18nKey } from '../../i18n';
import styles from '../styles/panels.module.css';

interface ViewHelpCardProps {
  locale: Locale;
  bodyKey: I18nKey;
  onDismiss: () => void;
  compact?: boolean;
}

/**
 * Reusable pixel-art Harbor Master callout card shown on first visit to any view
 * and toggleable anytime via the `?` header button.
 */
export function ViewHelpCard({ locale, bodyKey, onDismiss, compact = false }: ViewHelpCardProps) {
  return (
    <div
      className={`${styles.helpCard} ${compact ? styles.helpCardCompact : ''}`}
      role="note"
    >
      <span className={styles.helpBadge} aria-hidden="true">
        ?
      </span>
      <p className={styles.helpText}>{translate(locale, bodyKey)}</p>
      <button type="button" className={styles.helpDismissBtn} onClick={onDismiss}>
        {translate(locale, 'help.gotIt')}
      </button>
    </div>
  );
}
