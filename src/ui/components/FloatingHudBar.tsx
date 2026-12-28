import type { GameState, ThroughputLink } from '../../types/state';
import { formatDecimal, formatEur, formatRate, translate } from '../../i18n';
import { CoinIcon, SettingsIcon, StarIcon } from './Icons';
import styles from '../styles/shell.module.css';

interface FloatingHudBarProps {
  state: GameState;
  tutorialFinished: boolean;
  onTapCashPill: () => void;
  onCycleSpeed: () => void;
  onOpenSettings: () => void;
  onFocusBottleneck: (link: ThroughputLink) => void;
}

export function FloatingHudBar({
  state,
  tutorialFinished,
  onTapCashPill,
  onCycleSpeed,
  onOpenSettings,
  onFocusBottleneck,
}: FloatingHudBarProps) {
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;

  // Only show a gentle top-center alert pill after the tutorial AND when a real bottleneck exists
  const bottleneckLink = port.rates.bottleneckLink;
  const bottleneckUtil = port.rates.utilization[bottleneckLink] ?? 0;
  const showBottleneckPill =
    tutorialFinished && port.rates.balanceRatio < 0.72 && bottleneckUtil >= 0.92;

  const speedLabel = state.speed === 0 ? '❚❚' : `${state.speed}×`;
  const speedClass =
    state.speed === 0
      ? styles.circleControlPaused
      : state.speed > 1
        ? styles.circleControlFast
        : '';

  return (
    <header className={styles.topFloatingRow}>
      {/* Top-Left: Single Crisp Floating Cash + Star Pill */}
      <button
        type="button"
        className={styles.cashPill}
        onClick={onTapCashPill}
        aria-label={translate(locale, 'nav.economy')}
      >
        <span className={styles.coinBadge} aria-hidden="true">
          <CoinIcon size={18} />
        </span>
        <span className={styles.cashStack}>
          <span className={styles.cashAmount}>{formatEur(state.cash, locale)}</span>
          <span className={styles.cashRate}>{formatRate(port.ledger.netPerMin, locale)}</span>
        </span>
        <span className={styles.starChip}>
          <StarIcon size={12} />
          <span>{formatDecimal(port.reputation, locale, 1)}</span>
        </span>
      </button>

      {/* Top-Center: Tiny Friendly Bottleneck Pill ONLY when needed after tutorial */}
      {showBottleneckPill && (
        <button
          type="button"
          className={styles.bottleneckPill}
          onClick={() => onFocusBottleneck(bottleneckLink)}
        >
          {translate(locale, 'hud.bottleneckPill', {
            link: translate(locale, `link.${bottleneckLink}`),
          })}
        </button>
      )}

      {/* Top-Right: Just 2 Floating Circular Game Buttons (Speed Cycle + Settings) */}
      <div className={styles.topRightControls}>
        <button
          type="button"
          className={`${styles.circleControl} ${speedClass}`}
          onClick={onCycleSpeed}
          aria-label={translate(locale, 'hud.cycleSpeed')}
          title={translate(locale, `hud.speed.${state.speed}`)}
        >
          {speedLabel}
        </button>

        <button
          type="button"
          className={styles.circleControl}
          onClick={onOpenSettings}
          aria-label={translate(locale, 'nav.settings')}
          title={translate(locale, 'nav.settings')}
        >
          <SettingsIcon size={19} />
        </button>
      </div>
    </header>
  );
}
