import type { CSSProperties } from 'react';
import { STAGE1_MANAGER_LIST } from '../../data/entities';
import { getManagerUpgradeCost } from '../../sim/economy';
import type { GameState, ShiftPolicy } from '../../types/state';
import { formatDuration, formatEur, translate } from '../../i18n';
import { ViewHelpCard } from '../components/ViewHelpCard';
import styles from '../styles/panels.module.css';

interface ManagementViewProps {
  state: GameState;
  showHelp: boolean;
  onDismissHelp: () => void;
  onHireManager: (managerId: string) => void;
  onUpgradeManager: (managerId: string) => void;
  onActivateSkill: (managerId: string) => void;
  onSetShiftPolicy: (policy: ShiftPolicy) => void;
}

const POLICIES: ShiftPolicy[] = ['standard', 'night_watch', 'eco_shift'];

export function ManagementView({
  state,
  showHelp,
  onDismissHelp,
  onHireManager,
  onUpgradeManager,
  onActivateSkill,
  onSetShiftPolicy,
}: ManagementViewProps) {
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;

  return (
    <>
      {showHelp && (
        <ViewHelpCard
          locale={locale}
          bodyKey="help.management.body"
          onDismiss={onDismissHelp}
        />
      )}

      <h3 className={styles.sectionLabel}>{translate(locale, 'mgmt.managersSection')}</h3>

      {STAGE1_MANAGER_LIST.map((def) => {
        const mgr = state.managers[def.id];
        const hired = mgr?.hired ?? false;
        const level = mgr?.level ?? 1;
        const passivePct = Math.round(
          (def.passiveBonusBase + (level - 1) * def.passiveBonusPerLevel) * 100,
        );
        const upgradeCost = getManagerUpgradeCost(def, level);
        const activeRem = mgr ? Math.max(0, mgr.skillActiveUntilSec - state.simClockSec) : 0;
        const cdRem = mgr ? Math.max(0, mgr.skillCooldownUntilSec - state.simClockSec) : 0;
        const skillActive = activeRem > 0;
        const skillReady = hired && !skillActive && cdRem <= 0;

        return (
          <article key={def.id} className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.btnRow}>
                <div
                  className={styles.managerAvatar}
                  style={{ '--avatar-bg': def.portraitAccent } as CSSProperties}
                  aria-hidden="true"
                >
                  {def.id === 'lukas_weber' ? 'LW' : 'KB'}
                </div>
                <div>
                  <h4 className={styles.cardTitle}>
                    {translate(locale, `mgmt.manager.${def.id}.name`)}
                  </h4>
                  <p className={styles.cardSubtitle}>
                    {translate(locale, `mgmt.manager.${def.id}.role`)}
                  </p>
                </div>
              </div>
              {hired && (
                <span className={`${styles.badge} ${styles.badgeOptimal}`}>
                  {translate(locale, 'mgmt.level', { level })}
                </span>
              )}
            </div>

            <div className={styles.btnRow}>
              <span className={`${styles.badge} ${styles.badgeGold}`}>
                {translate(locale, 'mgmt.passiveBonus', {
                  pct: passivePct,
                  link: translate(locale, `link.${def.passiveLink}`),
                })}
              </span>
              <span className={`${styles.badge} ${styles.badgeNeutral}`}>
                {translate(locale, 'mgmt.offlineBonus', {
                  pct: Math.round(def.offlineEffBonus * 100),
                })}
              </span>
            </div>

            <p className={styles.cardSubtitle}>
              <strong>{translate(locale, `mgmt.manager.${def.id}.skill`)}:</strong>{' '}
              {translate(locale, `mgmt.manager.${def.id}.skillDesc`)}
            </p>

            {!hired ? (
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={state.cash < def.hireCost}
                onClick={() => onHireManager(def.id)}
              >
                {translate(locale, 'mgmt.hire', { cost: formatEur(def.hireCost, locale) })}
              </button>
            ) : (
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={`${styles.btnGold} ${styles.btnGrow}`}
                  disabled={!skillReady}
                  onClick={() => onActivateSkill(def.id)}
                >
                  {skillActive
                    ? translate(locale, 'mgmt.skillActive', { time: formatDuration(activeRem, locale) })
                    : skillReady
                      ? translate(locale, 'mgmt.skillReady')
                      : translate(locale, 'mgmt.skillCooldown', { time: formatDuration(cdRem, locale) })}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={state.cash < upgradeCost}
                  onClick={() => onUpgradeManager(def.id)}
                >
                  {translate(locale, 'mgmt.upgrade', { cost: formatEur(upgradeCost, locale) })}
                </button>
              </div>
            )}
          </article>
        );
      })}

      <h3 className={styles.sectionLabel}>{translate(locale, 'mgmt.shiftSection')}</h3>
      <p className={styles.inlineHint}>{translate(locale, 'help.management.shifts')}</p>

      <div className={styles.card} role="radiogroup" aria-label={translate(locale, 'mgmt.shiftSection')}>
        {POLICIES.map((policy) => {
          const active = port.shiftPolicy === policy;
          return (
            <button
              key={policy}
              type="button"
              role="radio"
              aria-checked={active}
              className={`${styles.policyCard} ${active ? styles.policyCardActive : ''}`}
              onClick={() => onSetShiftPolicy(policy)}
            >
              <span className={styles.policyName}>
                {active ? '● ' : '○ '}
                {translate(locale, `mgmt.shift.${policy}.name`)}
              </span>
              <span className={styles.cardSubtitle}>
                {translate(locale, `mgmt.shift.${policy}.desc`)}
              </span>
              <span className={styles.policyDelta}>
                {translate(locale, `mgmt.shift.${policy}.delta`)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
