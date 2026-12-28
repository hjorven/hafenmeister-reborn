import type { CSSProperties } from 'react';
import { STAGE1_CONSTANTS } from '../../data/buildings';
import type { GameState } from '../../types/state';
import {
  formatDecimal,
  formatDuration,
  formatEur,
  formatExpenseRate,
  formatPct,
  formatRate,
  translate,
} from '../../i18n';
import { SparklineSvg } from '../components/SparklineSvg';
import { ViewHelpCard } from '../components/ViewHelpCard';
import styles from '../styles/panels.module.css';

interface EconomyViewProps {
  state: GameState;
  showHelp: boolean;
  onDismissHelp: () => void;
  onUnlockProcessing: () => void;
  onAcceptContract: (contractId: string) => void;
  onClaimBridgeGrant: () => void;
}

export function EconomyView({
  state,
  showHelp,
  onDismissHelp,
  onUnlockProcessing,
  onAcceptContract,
  onClaimBridgeGrant,
}: EconomyViewProps) {
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;
  const ledger = port.ledger;

  const zoneBadgeClass =
    ledger.opexZone === 'healthy'
      ? styles.badgeOptimal
      : ledger.opexZone === 'warning'
        ? styles.badgeWarning
        : styles.badgeBottleneck;

  const visibleContracts = port.contracts.filter(
    (c) => c.status === 'offered' || c.status === 'active',
  );

  const grantCooldownRem = Math.max(
    0,
    port.lastBridgeGrantSec + STAGE1_CONSTANTS.bridgeGrantCooldownSec - state.simClockSec,
  );
  const showGrantCard = state.cash < 260 || grantCooldownRem > 0;

  return (
    <>
      {showHelp && (
        <ViewHelpCard
          locale={locale}
          bodyKey="help.economy.body"
          onDismiss={onDismissHelp}
        />
      )}

      {/* 3 Big Friendly Headline Numbers */}
      <div className={styles.statGridThree}>
        <div className={styles.statBox}>
          <span className={styles.statLabel}>{translate(locale, 'econ.summaryIncome')}</span>
          <span className={`${styles.statVal} ${styles.ledgerPos}`}>
            {formatRate(ledger.grossPerMin, locale)}
          </span>
        </div>
        <div className={styles.statBox}>
          <span className={styles.statLabel}>{translate(locale, 'econ.summaryCosts')}</span>
          <span className={`${styles.statVal} ${ledger.opexPerMin > 0.005 ? styles.ledgerNeg : styles.ledgerNeutral}`}>
            {formatExpenseRate(ledger.opexPerMin, locale)}
          </span>
        </div>
        <div className={styles.statBox}>
          <span className={styles.statLabel}>{translate(locale, 'econ.summaryProfit')}</span>
          <span className={`${styles.statVal} ${styles.ledgerPos}`}>
            {formatRate(ledger.netPerMin, locale)}
          </span>
        </div>
      </div>

      {/* Special Jobs (Contracts) — Fun & Actionable right at the top! */}
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>{translate(locale, 'econ.contractsTitle')}</h3>
        <p className={styles.inlineHint}>{translate(locale, 'help.economy.contracts')}</p>
        {visibleContracts.length === 0 ? (
          <p className={styles.cardSubtitle}>{translate(locale, 'econ.contractsEmpty')}</p>
        ) : (
          visibleContracts.map((c) => {
            const rem = Math.max(0, c.expiresAtSec - state.simClockSec);
            const pct = Math.min(1, c.deliveredUnits / Math.max(1, c.targetUnits));
            return (
              <div key={c.id} className={styles.statBox}>
                <div className={styles.rowBetween}>
                  <strong>{translate(locale, c.titleKey)}</strong>
                  <span className={`${styles.badge} ${c.status === 'active' ? styles.badgeOptimal : styles.badgeGold}`}>
                    {c.status === 'active'
                      ? translate(locale, 'econ.contractActive')
                      : translate(locale, 'econ.contractExpires', {
                          time: formatDuration(rem, locale),
                        })}
                  </span>
                </div>
                <div className={styles.rowBetween}>
                  <span className={styles.cardSubtitle}>
                    {translate(locale, 'econ.contractProgress', {
                      delivered: Math.round(c.deliveredUnits),
                      target: c.targetUnits,
                    })}
                  </span>
                  <span className={styles.ledgerPos}>
                    {translate(locale, 'econ.contractReward', {
                      cash: formatEur(c.rewardCash, locale),
                      rep: formatDecimal(c.rewardRep, locale, 2),
                    })}
                  </span>
                </div>
                {c.status === 'active' ? (
                  <div className={styles.progressTrack} aria-hidden="true">
                    <div
                      className={styles.progressFill}
                      style={{ '--pct': pct } as CSSProperties}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => onAcceptContract(c.id)}
                  >
                    {translate(locale, 'econ.contractAccept')}
                  </button>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Cold-Chain Upgrade Card */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{translate(locale, 'econ.processingTitle')}</h3>
          {port.processingUnlocked && (
            <span className={`${styles.badge} ${styles.badgeOptimal}`}>
              {translate(locale, 'econ.processingActive')}
            </span>
          )}
        </div>
        <p className={styles.inlineHint}>{translate(locale, 'help.economy.processing')}</p>
        {!port.processingUnlocked && (
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={state.cash < STAGE1_CONSTANTS.processingUnlockCost}
            onClick={onUnlockProcessing}
          >
            {translate(locale, 'econ.processingUnlock', {
              cost: formatEur(STAGE1_CONSTANTS.processingUnlockCost, locale),
            })}
          </button>
        )}
      </section>

      {/* Friendly Breakdown + Sparkline */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{translate(locale, 'econ.detailsTitle')}</h3>
          <span className={`${styles.badge} ${zoneBadgeClass}`}>
            {translate(locale, `econ.zone.${ledger.opexZone}`)} · {formatPct(ledger.opexRatio, locale)}
          </span>
        </div>
        <p className={styles.inlineHint}>{translate(locale, 'help.economy.ledger')}</p>

        <SparklineSvg
          netSeries={port.revenueHistory}
          opexSeries={port.opexHistory}
          ariaLabel={translate(locale, 'econ.sparklineTitle')}
        />

        <div className={styles.ledgerTable}>
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.rev.cargo')}</span>
            <span className={styles.ledgerPos}>{formatRate(ledger.cargoPerMin, locale)}</span>
          </div>
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.rev.berth')}</span>
            <span className={styles.ledgerPos}>{formatRate(ledger.berthPerMin, locale)}</span>
          </div>
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.rev.storage')}</span>
            <span className={styles.ledgerPos}>{formatRate(ledger.storagePerMin, locale)}</span>
          </div>
          {ledger.processingPerMin > 0.005 && (
            <div className={styles.ledgerRow}>
              <span className={styles.ledgerMuted}>{translate(locale, 'econ.rev.processing')}</span>
              <span className={styles.ledgerPos}>{formatRate(ledger.processingPerMin, locale)}</span>
            </div>
          )}
          {ledger.servicesPerMin > 0.005 && (
            <div className={styles.ledgerRow}>
              <span className={styles.ledgerMuted}>{translate(locale, 'econ.rev.services')}</span>
              <span className={styles.ledgerPos}>{formatRate(ledger.servicesPerMin, locale)}</span>
            </div>
          )}
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.opex.maint')}</span>
            <span className={ledger.maintOpexPerMin > 0.005 ? styles.ledgerNeg : styles.ledgerNeutral}>
              {formatExpenseRate(ledger.maintOpexPerMin, locale)}
            </span>
          </div>
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.opex.staff')}</span>
            <span className={ledger.staffOpexPerMin > 0.005 ? styles.ledgerNeg : styles.ledgerNeutral}>
              {formatExpenseRate(ledger.staffOpexPerMin, locale)}
            </span>
          </div>
          {ledger.managerOpexPerMin > 0.005 && (
            <div className={styles.ledgerRow}>
              <span className={styles.ledgerMuted}>{translate(locale, 'econ.opex.manager')}</span>
              <span className={styles.ledgerNeg}>
                {formatExpenseRate(ledger.managerOpexPerMin, locale)}
              </span>
            </div>
          )}
          <div className={styles.ledgerRow}>
            <span className={styles.ledgerMuted}>{translate(locale, 'econ.opex.util')}</span>
            <span className={ledger.utilOpexPerMin > 0.005 ? styles.ledgerNeg : styles.ledgerNeutral}>
              {formatExpenseRate(ledger.utilOpexPerMin, locale)}
            </span>
          </div>
        </div>

        {ledger.furloughActive && (
          <div className={styles.alertBox} role="alert">
            {translate(locale, 'econ.furloughNotice')}
          </div>
        )}
      </section>

      {/* Market Prices */}
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>{translate(locale, 'econ.marketsTitle')}</h3>
        <p className={styles.inlineHint}>{translate(locale, 'help.economy.markets')}</p>
        <div className={styles.statGrid}>
          {(['seafood', 'general'] as const).map((id) => {
            const m = state.markets[id];
            const arrow = m.trend > 0 ? '▲' : m.trend < 0 ? '▼' : '▬';
            const cls =
              m.trend > 0 ? styles.ledgerPos : m.trend < 0 ? styles.ledgerNeg : styles.ledgerMuted;
            return (
              <div key={id} className={styles.statBox}>
                <span className={styles.statLabel}>{translate(locale, `econ.market.${id}`)}</span>
                <span className={`${styles.statVal} ${cls}`}>
                  {arrow} {formatDecimal(m.current, locale, 2)}×
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {showGrantCard && (
        <section className={styles.card}>
          <h3 className={styles.cardTitle}>{translate(locale, 'econ.bridgeGrantTitle')}</h3>
          <p className={styles.cardSubtitle}>{translate(locale, 'econ.bridgeGrantDesc')}</p>
          <button
            type="button"
            className={styles.btnGold}
            disabled={grantCooldownRem > 0 || state.cash >= 260}
            onClick={onClaimBridgeGrant}
          >
            {grantCooldownRem > 0
              ? translate(locale, 'econ.bridgeGrantCooldown', {
                  time: formatDuration(grantCooldownRem, locale),
                })
              : translate(locale, 'econ.bridgeGrantBtn')}
          </button>
        </section>
      )}
    </>
  );
}
