import type { CSSProperties } from 'react';
import { NORDHAFEN_STAGE1_SLOTS } from '../../data/nordhafen';
import type { GameState, ThroughputLink } from '../../types/state';
import { formatEur, formatPct, translate } from '../../i18n';
import { FocusIcon } from '../components/Icons';
import { ViewHelpCard } from '../components/ViewHelpCard';
import styles from '../styles/panels.module.css';

interface LogisticsViewProps {
  state: GameState;
  showHelp: boolean;
  onDismissHelp: () => void;
  onFocusLink: (link: ThroughputLink) => void;
  onFocusVessel: (vesselId: string) => void;
  onPrioritizeVessel: (vesselId: string) => void;
  onSelectBuilding: (buildingId: string, slotId: string) => void;
  onSelectEmptySlot: (slotId: string) => void;
}

const LINKS: ThroughputLink[] = ['approach', 'quay', 'yard', 'hinterland'];

export function LogisticsView({
  state,
  showHelp,
  onDismissHelp,
  onFocusLink,
  onFocusVessel,
  onPrioritizeVessel,
  onSelectBuilding,
  onSelectEmptySlot,
}: LogisticsViewProps) {
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;
  const vessels = Object.values(port.vessels);

  const berthSlots = NORDHAFEN_STAGE1_SLOTS.filter((s) => s.zone === 'WATER_BERTH');
  const buildingBySlot = new Map(Object.values(port.buildings).map((b) => [b.slotId, b]));
  const vesselByBerth = new Map(
    vessels.filter((v) => v.berthSlotId).map((v) => [v.berthSlotId as string, v]),
  );

  return (
    <>
      {showHelp && (
        <ViewHelpCard
          locale={locale}
          bodyKey="help.logistics.body"
          onDismiss={onDismissHelp}
        />
      )}

      {/* Active Boats Right at Top */}
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          {translate(locale, 'log.vesselsTitle', { count: vessels.length })}
        </h3>
        <p className={styles.inlineHint}>{translate(locale, 'help.logistics.vessels')}</p>
        {vessels.length === 0 ? (
          <p className={styles.cardSubtitle}>{translate(locale, 'log.vesselsEmpty')}</p>
        ) : (
          vessels.map((v) => (
            <div key={v.id} className={styles.statBox}>
              <div className={styles.rowBetween}>
                <strong>
                  {v.name} · {translate(locale, `vessel.class.${v.classId}`)}
                </strong>
                <span className={`${styles.badge} ${styles.badgeGold}`}>
                  +{formatEur(v.payoutEstimate, locale)}
                </span>
              </div>
              <span className={styles.cardSubtitle}>
                {translate(locale, `vessel.phase.${v.phase}`)}
                {v.berthSlotId ? ` · ${translate(locale, `slot.${v.berthSlotId}`)}` : ''}
              </span>
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnGrow}`}
                  disabled={v.priority || v.phase === 'departing'}
                  onClick={() => onPrioritizeVessel(v.id)}
                >
                  {v.priority
                    ? translate(locale, 'inspector.vessel.prioritized')
                    : translate(locale, 'inspector.vessel.prioritize')}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => onFocusVessel(v.id)}
                >
                  <FocusIcon size={15} />
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Simple Harbor Load Bars */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{translate(locale, 'log.flowTitle')}</h3>
          <span className={`${styles.badge} ${styles.badgeNeutral}`}>
            {translate(locale, 'log.servicedTotal')}: {port.totalVesselsServiced}
          </span>
        </div>
        {LINKS.map((link) => {
          const util = port.rates.utilization[link] ?? 0;
          const isBottleneck = port.rates.bottleneckLink === link && port.rates.balanceRatio < 0.85;
          const fillClass = isBottleneck
            ? styles.progressFillBottleneck
            : util >= 0.82
              ? styles.progressFillWarning
              : '';
          const statusKey = isBottleneck
            ? 'link.status.bottleneck'
            : util >= 0.82
              ? 'link.status.warning'
              : 'link.status.optimal';

          return (
            <button
              key={link}
              type="button"
              className={styles.listItemBtn}
              onClick={() => onFocusLink(link)}
            >
              <div className={styles.rowBetween}>
                <strong>{translate(locale, `link.${link}`)}</strong>
                <span className="tabular">
                  {translate(locale, statusKey)} · {formatPct(util, locale)}
                </span>
              </div>
              <span className={styles.inlineHint}>
                {translate(locale, `help.logistics.link.${link}`)}
              </span>
              <div className={styles.progressTrack} aria-hidden="true">
                <div
                  className={`${styles.progressFill} ${fillClass}`}
                  style={{ '--pct': Math.min(1, util) } as CSSProperties}
                />
              </div>
            </button>
          );
        })}
      </section>

      {/* Clickable Piers */}
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>{translate(locale, 'log.berthsTitle')}</h3>
        {berthSlots.map((slot) => {
          const b = buildingBySlot.get(slot.id);
          const v = vesselByBerth.get(slot.id);
          return (
            <button
              key={slot.id}
              type="button"
              className={styles.listItemBtn}
              onClick={() => (b ? onSelectBuilding(b.id, slot.id) : onSelectEmptySlot(slot.id))}
            >
              <div className={styles.rowBetween}>
                <strong>
                  {translate(locale, `slot.${slot.id}`)}
                  {b
                    ? ` · ${translate(locale, `building.${b.defId}.name`)} (${translate(locale, 'inspector.building.level', { level: b.level })})`
                    : ''}
                </strong>
                <span
                  className={`${styles.badge} ${
                    !b ? styles.badgeNeutral : v ? styles.badgeGold : styles.badgeOptimal
                  }`}
                >
                  {!b
                    ? translate(locale, 'log.berthUnbuilt')
                    : v
                      ? translate(locale, 'log.berthOccupied', { vessel: v.name })
                      : translate(locale, 'log.berthFree')}
                </span>
              </div>
            </button>
          );
        })}
      </section>
    </>
  );
}
