import type { Locale, OfflineSummary } from '../../types/state';
import { formatDuration, formatEur, formatPct, translate } from '../../i18n';
import { ModalDialog } from '../components/ModalDialog';
import panelStyles from '../styles/panels.module.css';
import modalStyles from '../styles/modals.module.css';

interface OfflineModalProps {
  open: boolean;
  locale: Locale;
  summary: OfflineSummary | null;
  onDismiss: () => void;
}

export function OfflineModal({ open, locale, summary, onDismiss }: OfflineModalProps) {
  if (!summary) return null;

  return (
    <ModalDialog
      open={open}
      onClose={onDismiss}
      title={translate(locale, 'offline.title')}
      subtitle={translate(locale, 'offline.subtitle')}
      closeLabel={translate(locale, 'settings.close')}
      footer={
        <button type="button" className={panelStyles.btnPrimary} onClick={onDismiss} autoFocus>
          {translate(locale, 'offline.collect')}
        </button>
      }
    >
      <div className={modalStyles.offlineHero}>
        <span className={modalStyles.offlineHeroLabel}>{translate(locale, 'offline.net')}</span>
        <span className={modalStyles.offlineHeroAmount}>
          {formatEur(summary.netEarned, locale, { signed: true })}
        </span>
      </div>

      <div className={panelStyles.statGrid}>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>{translate(locale, 'offline.timeAway')}</span>
          <span className={panelStyles.statVal}>{formatDuration(summary.elapsedSec, locale)}</span>
        </div>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>
            {translate(locale, 'offline.countedTime', {
              cap: formatDuration(summary.capSec, locale),
            })}
          </span>
          <span className={panelStyles.statVal}>{formatDuration(summary.cappedSec, locale)}</span>
        </div>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>{translate(locale, 'offline.efficiency')}</span>
          <span className={panelStyles.statVal}>{formatPct(summary.efficiency, locale)}</span>
        </div>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>{translate(locale, 'offline.vessels')}</span>
          <span className={panelStyles.statVal}>{summary.vesselsHandled}</span>
        </div>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>{translate(locale, 'offline.gross')}</span>
          <span className={`${panelStyles.statVal} ${panelStyles.ledgerPos}`}>
            {formatEur(summary.grossEarned, locale, { signed: true })}
          </span>
        </div>
        <div className={panelStyles.statBox}>
          <span className={panelStyles.statLabel}>{translate(locale, 'offline.opex')}</span>
          <span className={`${panelStyles.statVal} ${panelStyles.ledgerNeg}`}>
            {formatEur(-summary.opexPaid, locale, { signed: true })}
          </span>
        </div>
      </div>

      <div className={modalStyles.tipBanner}>
        ◆{' '}
        {translate(locale, 'offline.bottleneckTip', {
          link: translate(locale, `link.${summary.topBottleneck}`),
        })}
      </div>

      {summary.furloughTriggered && (
        <div className={panelStyles.alertBox}>{translate(locale, 'offline.furloughNote')}</div>
      )}
    </ModalDialog>
  );
}
