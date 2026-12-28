import { useState, type CSSProperties } from 'react';
import { STAGE1_CONSTANTS } from '../../data/buildings';
import type { GameState, PortId } from '../../types/state';
import { formatDecimal, formatEur, translate } from '../../i18n';
import { NauticalSeaChart } from '../components/NauticalSeaChart';
import { ViewHelpCard } from '../components/ViewHelpCard';
import styles from '../styles/panels.module.css';

interface WorldMapViewProps {
  state: GameState;
  showHelp: boolean;
  onDismissHelp: () => void;
}

const HORIZON_PORTS: { id: PortId; stage: number; active: boolean }[] = [
  { id: 'nordhafen', stage: 1, active: true },
  { id: 'fjordvik', stage: 2, active: false },
  { id: 'solviento', stage: 3, active: false },
  { id: 'deltastadt', stage: 4, active: false },
  { id: 'borealis', stage: 5, active: false },
];

export function WorldMapView({ state, showHelp, onDismissHelp }: WorldMapViewProps) {
  const [selectedPort, setSelectedPort] = useState<PortId>(state.activePortId);
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;

  const cashPct = Math.min(1, state.cash / STAGE1_CONSTANTS.stage2CharterCash);
  const repPct = Math.min(1, port.reputation / STAGE1_CONSTANTS.stage2CharterRep);
  const charterReady =
    state.cash >= STAGE1_CONSTANTS.stage2CharterCash &&
    port.reputation >= STAGE1_CONSTANTS.stage2CharterRep;

  return (
    <>
      {showHelp && (
        <ViewHelpCard
          locale={locale}
          bodyKey="help.world.body"
          onDismiss={onDismissHelp}
        />
      )}

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{translate(locale, 'world.stage2Title')}</h3>
          <span className={`${styles.badge} ${charterReady ? styles.badgeOptimal : styles.badgeGold}`}>
            {charterReady ? '✓ 100 %' : `${Math.round(((cashPct + repPct) / 2) * 100)} %`}
          </span>
        </div>

        <p className={styles.cardSubtitle}>
          {charterReady
            ? translate(locale, 'world.stage2Ready')
            : translate(locale, 'world.stage2Desc')}
        </p>

        <div>
          <div className={styles.rowBetween}>
            <span className={styles.statLabel}>{translate(locale, 'world.reqCash')}</span>
            <span className="tabular">
              <strong>{formatEur(state.cash, locale)}</strong> /{' '}
              {formatEur(STAGE1_CONSTANTS.stage2CharterCash, locale)}
            </span>
          </div>
          <div className={styles.progressTrack} aria-hidden="true">
            <div
              className={`${styles.progressFill} ${cashPct >= 1 ? '' : styles.progressFillGold}`}
              style={{ '--pct': cashPct } as CSSProperties}
            />
          </div>
        </div>

        <div>
          <div className={styles.rowBetween}>
            <span className={styles.statLabel}>{translate(locale, 'world.reqRep')}</span>
            <span className="tabular">
              <strong>{formatDecimal(port.reputation, locale, 2)}★</strong> /{' '}
              {formatDecimal(STAGE1_CONSTANTS.stage2CharterRep, locale, 2)}★
            </span>
          </div>
          <div className={styles.progressTrack} aria-hidden="true">
            <div
              className={`${styles.progressFill} ${repPct >= 1 ? '' : styles.progressFillGold}`}
              style={{ '--pct': repPct } as CSSProperties}
            />
          </div>
        </div>
      </section>

      <NauticalSeaChart
        locale={locale}
        activePortId={state.activePortId}
        selectedPortId={selectedPort}
        onSelectPort={setSelectedPort}
      />

      <h3 className={styles.sectionLabel}>{translate(locale, 'world.horizonTitle')}</h3>

      {HORIZON_PORTS.map((item) => {
        const isSelected = selectedPort === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`${styles.policyCard} ${isSelected ? styles.policyCardActive : ''}`}
            onClick={() => setSelectedPort(item.id)}
          >
            <div className={styles.rowBetween}>
              <span className={styles.policyName}>
                {translate(locale, `app.portName.${item.id}`)}
              </span>
              <span className={`${styles.badge} ${item.active ? styles.badgeOptimal : styles.badgeNeutral}`}>
                {item.active
                  ? translate(locale, 'world.portStatus.active')
                  : translate(locale, 'world.portStatus.locked', { stage: item.stage })}
              </span>
            </div>
            <span className={styles.cardSubtitle}>
              {translate(locale, `world.portDesc.${item.id}`)}
            </span>
          </button>
        );
      })}
    </>
  );
}
