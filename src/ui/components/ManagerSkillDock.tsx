import { STAGE1_MANAGER_LIST } from '../../data/entities';
import type { GameState } from '../../types/state';
import { formatDuration, translate } from '../../i18n';
import shellStyles from '../styles/shell.module.css';
import styles from '../styles/panels.module.css';

interface ManagerSkillDockProps {
  state: GameState;
  onActivateSkill: (managerId: string) => void;
}

export function ManagerSkillDock({ state, onActivateSkill }: ManagerSkillDockProps) {
  const locale = state.settings.locale;
  const hired = STAGE1_MANAGER_LIST.filter((def) => state.managers[def.id]?.hired);

  if (hired.length === 0) return null;

  return (
    <div className={shellStyles.skillDock} role="region" aria-label={translate(locale, 'mgmt.managersSection')}>
      {hired.map((def) => {
        const mgr = state.managers[def.id];
        if (!mgr) return null;

        const activeRemaining = Math.max(0, mgr.skillActiveUntilSec - state.simClockSec);
        const cdRemaining = Math.max(0, mgr.skillCooldownUntilSec - state.simClockSec);
        const isActive = activeRemaining > 0;
        const isReady = !isActive && cdRemaining <= 0;

        let ringFraction = 1;
        if (isActive) {
          ringFraction = Math.min(1, activeRemaining / def.skillDurationSec);
        } else if (cdRemaining > 0) {
          ringFraction = Math.max(0, 1 - cdRemaining / def.skillCooldownSec);
        }

        const radius = 20;
        const circumference = 2 * Math.PI * radius;
        const dashOffset = circumference * (1 - ringFraction);

        const skillTitle = translate(locale, `mgmt.manager.${def.id}.skill`);
        const tagText = isActive
          ? formatDuration(activeRemaining, locale)
          : isReady
            ? '⚡'
            : formatDuration(cdRemaining, locale);

        return (
          <button
            key={def.id}
            type="button"
            disabled={!isReady}
            onClick={() => onActivateSkill(def.id)}
            className={`${styles.skillCircleBtn} ${
              isActive ? styles.skillCircleActive : isReady ? styles.skillCircleReady : ''
            }`}
            title={skillTitle}
            aria-label={skillTitle}
          >
            <svg className={styles.skillCircleSvg} viewBox="0 0 50 50" aria-hidden="true">
              <circle
                cx="25"
                cy="25"
                r={radius}
                fill="none"
                stroke="var(--border-subtle)"
                strokeWidth="4"
              />
              <circle
                cx="25"
                cy="25"
                r={radius}
                fill="none"
                stroke={isActive ? 'var(--cta-green)' : isReady ? 'var(--accent-gold)' : 'var(--accent-sea)'}
                strokeWidth="4"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 25 25)"
              />
              <text
                x="25"
                y="29"
                textAnchor="middle"
                fontSize="13"
                fontWeight="800"
                fill="var(--ink-primary)"
              >
                {def.id === 'lukas_weber' ? 'LW' : 'KB'}
              </text>
            </svg>
            <span className={styles.skillTimerTag}>{tagText}</span>
          </button>
        );
      })}
    </div>
  );
}
