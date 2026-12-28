import type { CSSProperties } from 'react';
import { STAGE1_BUILDINGS, STAGE1_BUILDING_LIST } from '../../data/buildings';
import { getBuildCost } from '../../sim/economy';
import { getAvailableSlotsForBuilding, previewPlacementSynergy } from '../../sim/gridGraph';
import type { GameState } from '../../types/state';
import { formatEur, translate } from '../../i18n';
import { CloseIcon } from './Icons';
import { ViewHelpCard } from './ViewHelpCard';
import shellStyles from '../styles/shell.module.css';
import styles from '../styles/panels.module.css';

interface BlueprintDockProps {
  state: GameState;
  selectedDefId: string | null;
  selectedSlotId: string | null;
  showHelp: boolean;
  onToggleHelp: () => void;
  onDismissHelp: () => void;
  onSelectBlueprint: (defId: string | null) => void;
  onSelectSlot: (slotId: string) => void;
  onConfirmBuild: (defId: string, slotId: string) => void;
  onClose: () => void;
}

export function BlueprintDock({
  state,
  selectedDefId,
  selectedSlotId,
  showHelp,
  onToggleHelp,
  onDismissHelp,
  onSelectBlueprint,
  onSelectSlot,
  onConfirmBuild,
  onClose,
}: BlueprintDockProps) {
  const locale = state.settings.locale;
  const port = state.ports.nordhafen;

  const countByDef = new Map<string, number>();
  for (const b of Object.values(port.buildings)) {
    countByDef.set(b.defId, (countByDef.get(b.defId) ?? 0) + 1);
  }

  // Only show buildable structures (hide starter-only 1/1 beacons/gate once maxed)
  const buildableList = STAGE1_BUILDING_LIST.filter((def) => {
    const count = countByDef.get(def.id) ?? 0;
    return def.baseBuildCost > 0 || count < def.maxCount;
  });

  const selectedDef = selectedDefId ? STAGE1_BUILDINGS[selectedDefId] ?? null : null;
  const selectedExistingCount = selectedDef ? countByDef.get(selectedDef.id) ?? 0 : 0;
  const selectedCost = selectedDef ? getBuildCost(selectedDef, selectedExistingCount) : 0;
  const availableSlots = selectedDef ? getAvailableSlotsForBuilding(port, selectedDef.id) : [];

  const validSelectedSlot =
    selectedDef && selectedSlotId && availableSlots.some((s) => s.id === selectedSlotId)
      ? selectedSlotId
      : null;

  const synergyPreview =
    selectedDef && validSelectedSlot
      ? previewPlacementSynergy(port, selectedDef.id, validSelectedSlot)
      : null;

  const canAffordSelected = selectedDef !== null && state.cash >= selectedCost;

  // When a blueprint is selected, show ONE ultra-clean placement pill leaving 85% of the harbor open!
  if (selectedDef) {
    return (
      <section className={styles.buildPlacementPill} aria-label={translate(locale, 'build.title')}>
        <div className={styles.buildTopRow}>
          <div className={styles.btnRow}>
            <span
              className={styles.swatchDot}
              style={{ '--accent-swatch': selectedDef.accentHex } as CSSProperties}
              aria-hidden="true"
            />
            <strong className={styles.buildStripTitle}>
              {translate(locale, 'build.selectSlotPrompt', {
                name: translate(locale, `building.${selectedDef.id}.name`),
              })}
            </strong>
          </div>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => onSelectBlueprint(null)}
          >
            {translate(locale, 'build.cancelBtn')}
          </button>
        </div>

        {availableSlots.length > 0 && (
          <div className={styles.slotQuickRow}>
            <span className={styles.cardSubtitle}>{translate(locale, 'build.pickSlotHint')}</span>
            {availableSlots.map((slot) => (
              <button
                key={slot.id}
                type="button"
                className={`${styles.slotChipBtn} ${
                  validSelectedSlot === slot.id ? styles.slotChipBtnActive : ''
                }`}
                onClick={() => onSelectSlot(slot.id)}
              >
                {translate(locale, `slot.${slot.id}`)}
              </button>
            ))}
          </div>
        )}

        <div className={styles.rowBetween}>
          {synergyPreview && synergyPreview.synergyBonus > 0 ? (
            <span className={`${styles.badge} ${styles.badgeGold}`}>
              {translate(locale, 'build.synergyPreview', {
                pct: Math.round(synergyPreview.synergyBonus * 100),
              })}
            </span>
          ) : (
            <span className={styles.cardSubtitle}>
              {translate(locale, `building.${selectedDef.id}.benefit`)}
            </span>
          )}

          {validSelectedSlot && (
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={!canAffordSelected}
              onClick={() => onConfirmBuild(selectedDef.id, validSelectedSlot)}
            >
              ✓ {translate(locale, 'build.confirmBtn', { cost: formatEur(selectedCost, locale) })}
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className={styles.buildStripCard} aria-label={translate(locale, 'build.title')}>
      <div className={styles.buildTopRow}>
        <h3 className={styles.buildStripTitle}>{translate(locale, 'build.title')}</h3>
        <div className={shellStyles.sheetHeaderActions}>
          <button
            type="button"
            className={`${shellStyles.helpCircle} ${showHelp ? shellStyles.helpCircleActive : ''}`}
            onClick={onToggleHelp}
            aria-pressed={showHelp}
            aria-label={translate(locale, 'help.toggleLabel')}
            title={translate(locale, 'help.toggleLabel')}
          >
            ?
          </button>
          <button
            type="button"
            className={shellStyles.closeCircle}
            onClick={onClose}
            aria-label={translate(locale, 'nav.closePanel')}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      {showHelp && (
        <ViewHelpCard
          locale={locale}
          bodyKey="help.construction.body"
          onDismiss={onDismissHelp}
          compact
        />
      )}

      <div className={styles.buildRow}>
        {buildableList.map((def) => {
          const count = countByDef.get(def.id) ?? 0;
          const maxed = count >= def.maxCount;
          const openSlots = getAvailableSlotsForBuilding(port, def.id);
          const cost = getBuildCost(def, count);
          const affordable = state.cash >= cost;
          const disabled = maxed || openSlots.length === 0;

          return (
            <button
              key={def.id}
              type="button"
              disabled={disabled}
              className={styles.buildCard}
              onClick={() => onSelectBlueprint(def.id)}
            >
              <div className={styles.buildCardHeader}>
                <span
                  className={styles.swatchDot}
                  style={{ '--accent-swatch': def.accentHex } as CSSProperties}
                  aria-hidden="true"
                />
                <span className={styles.buildCardName}>
                  {translate(locale, `building.${def.id}.name`)}
                </span>
                <span className={styles.buildCardCount}>
                  {count}/{def.maxCount}
                </span>
              </div>

              <span className={styles.buildCardBenefit}>
                {translate(locale, `building.${def.id}.benefit`)}
              </span>

              <div
                className={`${styles.buildPricePill} ${
                  disabled || !affordable ? styles.buildPriceUnaffordable : ''
                }`}
              >
                {maxed
                  ? translate(locale, 'build.maxReached')
                  : openSlots.length === 0
                    ? translate(locale, 'build.noValidSlots')
                    : formatEur(cost, locale)}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
