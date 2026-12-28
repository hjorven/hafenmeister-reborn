import { useState, type CSSProperties } from 'react';
import {
  getNextMilestoneLevel,
  MILESTONE_LEVELS,
  MILESTONE_MULTIPLIERS,
  STAGE1_BUILDINGS,
} from '../../data/buildings';
import {
  getCumulativeUpgradeSpend,
  getEffectiveBuildingCapacity,
  getUpgradeQuote,
} from '../../sim/economy';
import type { BuildingInstance, BuyMode, GameState } from '../../types/state';
import { formatDecimal, formatEur, translate } from '../../i18n';
import { CloseIcon } from '../components/Icons';
import shellStyles from '../styles/shell.module.css';
import styles from '../styles/panels.module.css';

interface BuildingInspectorProps {
  state: GameState;
  building: BuildingInstance;
  buyMode: BuyMode;
  highlightUpgrade?: boolean;
  onChangeBuyMode: (mode: BuyMode) => void;
  onUpgrade: (buildingId: string, mode: BuyMode) => void;
  onToggle: (buildingId: string) => void;
  onDemolish: (buildingId: string) => void;
  onClose: () => void;
}

const BUY_MODES: BuyMode[] = ['x1', 'x10', 'next'];

export function BuildingInspector({
  state,
  building,
  buyMode,
  highlightUpgrade = false,
  onChangeBuyMode,
  onUpgrade,
  onToggle,
  onDemolish,
  onClose,
}: BuildingInspectorProps) {
  const [confirmingDemolish, setConfirmingDemolish] = useState(false);
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;
  const def = STAGE1_BUILDINGS[building.defId];

  if (!def) return null;

  const quote = getUpgradeQuote(building, buyMode);
  const canAfford = quote.levelsToAdd > 0 && state.cash >= quote.totalCost;
  const capacity = getEffectiveBuildingCapacity(
    building,
    state.managers,
    state.simClockSec,
    port.shiftPolicy,
  );
  const nextMilestone = getNextMilestoneLevel(building.level);
  const prevMilestone = [...MILESTONE_LEVELS].reverse().find((ml) => building.level >= ml) ?? 0;
  const milestonePct = Math.min(
    1,
    Math.max(0, (building.level - prevMilestone) / Math.max(1, nextMilestone - prevMilestone)),
  );
  const nextMult = MILESTONE_MULTIPLIERS[nextMilestone] ?? 1.5;

  const demolishRefund = Math.round(
    (def.baseBuildCost + getCumulativeUpgradeSpend(def, building.level)) * 0.6,
  );

  return (
    <section className={shellStyles.inspectorCard} aria-label={translate(locale, `building.${def.id}.name`)}>
      <div className={shellStyles.inspectorTopBar}>
        <div className={shellStyles.inspectorTitleRow}>
          <span
            className={styles.swatchDot}
            style={{ '--accent-swatch': def.accentHex } as CSSProperties}
            aria-hidden="true"
          />
          <h2 className={shellStyles.inspectorTitle}>
            {translate(locale, `building.${def.id}.name`)}
          </h2>
          <span className={`${styles.badge} ${styles.badgeOptimal}`}>
            {translate(locale, 'inspector.building.level', { level: building.level })}
          </span>
          {!building.enabled && (
            <span className={`${styles.badge} ${styles.badgeWarning}`}>
              {translate(locale, 'inspector.building.pausedBadge')}
            </span>
          )}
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

      {/* Clean 2-chip metrics row */}
      <div className={styles.metricChipRow}>
        <span className={styles.metricChip}>
          <span>{translate(locale, 'inspector.building.capacity')}:</span>
          <strong>
            {translate(locale, 'inspector.building.perMin', {
              val: formatDecimal(capacity, locale, 1),
            })}
          </strong>
        </span>
        {building.synergyBonus > 0 && (
          <span className={`${styles.badge} ${styles.badgeGold}`}>
            ✨ {translate(locale, 'inspector.building.synergy')}: +{Math.round(building.synergyBonus * 100)} %
          </span>
        )}
      </div>

      {/* Clean Milestone Progress Bar */}
      <div>
        <div className={styles.rowBetween}>
          <span className={styles.cardSubtitle}>
            {translate(locale, 'inspector.building.milestone', {
              target: nextMilestone,
              mult: formatDecimal(nextMult, locale, 1),
            })}
          </span>
          <span className="tabular">
            <strong>{building.level}</strong>/{nextMilestone}
          </span>
        </div>
        <div className={styles.progressTrack} aria-hidden="true">
          <div
            className={`${styles.progressFill} ${styles.progressFillGold}`}
            style={{ '--pct': milestonePct } as CSSProperties}
          />
        </div>
      </div>

      {/* ONE Big Joyful Emerald CTA + Compact +1 | +10 | Goal Toggle */}
      <div className={styles.btnRow}>
        <div className={styles.segmented} role="group" aria-label="Upgrade step">
          {BUY_MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={`${styles.segmentedBtn} ${buyMode === m ? styles.segmentedBtnActive : ''}`}
              onClick={() => onChangeBuyMode(m)}
              aria-pressed={buyMode === m}
            >
              {translate(locale, `inspector.building.buyMode.${m}`)}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`${styles.btnPrimary} ${styles.btnGrow} ${
            highlightUpgrade && canAfford ? shellStyles.tutorialHighlight : ''
          }`}
          disabled={!canAfford}
          onClick={() => onUpgrade(building.id, buyMode)}
        >
          {translate(locale, 'inspector.building.upgrade')}
          {quote.levelsToAdd > 1 ? ` +${quote.levelsToAdd}` : ''} ·{' '}
          {formatEur(quote.totalCost, locale)}
        </button>
      </div>

      {/* Quiet Footer Links */}
      <div className={styles.quietFooter}>
        <button
          type="button"
          className={styles.btnTextQuiet}
          onClick={() => onToggle(building.id)}
        >
          {building.enabled
            ? translate(locale, 'inspector.building.pause')
            : translate(locale, 'inspector.building.enable')}
        </button>

        {def.canDemolish && !confirmingDemolish && (
          <button
            type="button"
            className={styles.btnTextDanger}
            onClick={() => setConfirmingDemolish(true)}
          >
            {translate(locale, 'inspector.building.demolish')}
          </button>
        )}

        {def.canDemolish && confirmingDemolish && (
          <button
            type="button"
            className={styles.btnTextDanger}
            onClick={() => {
              setConfirmingDemolish(false);
              onDemolish(building.id);
            }}
          >
            {translate(locale, 'inspector.building.demolishConfirm', {
              refund: formatEur(demolishRefund, locale),
            })}
          </button>
        )}
      </div>
    </section>
  );
}
