import { useEffect, useState } from 'react';
import type {
  Locale,
  QualityPreset,
  ThemePreference,
  UserSettings,
} from '../../types/state';
import type { WorldPerfStats } from '../../types/world-bridge';
import { formatDecimal, translate } from '../../i18n';
import { ModalDialog } from '../components/ModalDialog';
import panelStyles from '../styles/panels.module.css';
import modalStyles from '../styles/modals.module.css';

interface SettingsModalProps {
  open: boolean;
  settings: UserSettings;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onExportSave: () => Promise<string>;
  onImportSave: (encoded: string) => Promise<{ ok: boolean; error?: string }>;
  onResetNewGame: () => void;
  getPerfStats: () => WorldPerfStats | null;
}

const THEMES: ThemePreference[] = ['auto', 'daylight', 'night'];
const QUALITIES: QualityPreset[] = ['auto', 'eco', 'balanced', 'ultra'];

export function SettingsModal({
  open,
  settings,
  onClose,
  onUpdateSettings,
  onExportSave,
  onImportSave,
  onResetNewGame,
  getPerfStats,
}: SettingsModalProps) {
  const locale = settings.locale;
  const [saveCode, setSaveCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [importStatus, setImportStatus] = useState<'idle' | 'ok' | 'err'>('idle');
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [perf, setPerf] = useState<WorldPerfStats | null>(null);

  useEffect(() => {
    if (!open) return;
    setPerf(getPerfStats());
    const timer = window.setInterval(() => {
      setPerf(getPerfStats());
    }, 500);
    return () => window.clearInterval(timer);
  }, [open, getPerfStats]);

  const handleGenerateExport = async () => {
    const code = await onExportSave();
    setSaveCode(code);
    setCopied(false);
    setImportStatus('idle');
  };

  const handleCopy = async () => {
    const code = saveCode || (await onExportSave());
    if (!saveCode) setSaveCode(code);
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in non-secure context; textarea remains selectable
    }
  };

  const handleImport = async () => {
    const trimmed = saveCode.trim();
    if (!trimmed) {
      setImportStatus('err');
      return;
    }
    const res = await onImportSave(trimmed);
    setImportStatus(res.ok ? 'ok' : 'err');
  };

  return (
    <>
      <ModalDialog
        open={open}
        onClose={onClose}
        title={translate(locale, 'settings.title')}
        closeLabel={translate(locale, 'settings.close')}
        footer={
          <button type="button" className={panelStyles.btnPrimary} onClick={onClose}>
            {translate(locale, 'settings.close')}
          </button>
        }
      >
        {/* Language Toggle */}
        <div className={modalStyles.fieldRow}>
          <span className={modalStyles.fieldLabel}>{translate(locale, 'settings.language')}</span>
          <div className={panelStyles.segmented} role="group" aria-label="Language">
            {(['de', 'en'] as Locale[]).map((loc) => (
              <button
                key={loc}
                type="button"
                className={`${panelStyles.segmentedBtn} ${
                  settings.locale === loc ? panelStyles.segmentedBtnActive : ''
                }`}
                aria-pressed={settings.locale === loc}
                onClick={() => onUpdateSettings({ locale: loc })}
              >
                {loc === 'de' ? 'Deutsch' : 'English'}
              </button>
            ))}
          </div>
        </div>

        {/* Theme Selector */}
        <div className={modalStyles.fieldRow}>
          <span className={modalStyles.fieldLabel}>{translate(locale, 'settings.theme')}</span>
          <div className={panelStyles.segmented} role="group" aria-label={translate(locale, 'settings.theme')}>
            {THEMES.map((theme) => (
              <button
                key={theme}
                type="button"
                className={`${panelStyles.segmentedBtn} ${
                  settings.theme === theme ? panelStyles.segmentedBtnActive : ''
                }`}
                aria-pressed={settings.theme === theme}
                onClick={() => onUpdateSettings({ theme })}
              >
                {translate(locale, `settings.theme.${theme}`)}
              </button>
            ))}
          </div>
        </div>

        {/* 3D Quality Preset + Live FPS/Draw-Call Telemetry */}
        <div className={modalStyles.fieldStack}>
          <div className={modalStyles.fieldRow}>
            <span className={modalStyles.fieldLabel}>{translate(locale, 'settings.quality')}</span>
            <div className={panelStyles.segmented} role="group" aria-label={translate(locale, 'settings.quality')}>
              {QUALITIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  className={`${panelStyles.segmentedBtn} ${
                    settings.quality === q ? panelStyles.segmentedBtnActive : ''
                  }`}
                  aria-pressed={settings.quality === q}
                  onClick={() => onUpdateSettings({ quality: q })}
                >
                  {translate(locale, `settings.quality.${q}`)}
                </button>
              ))}
            </div>
          </div>
          {perf && (
            <div className={modalStyles.perfBadge}>
              {translate(locale, 'settings.perfBadge', {
                fps: Math.round(perf.fps),
                calls: perf.drawCalls,
                dpr: formatDecimal(perf.dpr, locale, 2),
                tier: perf.qualityTier,
              })}
            </div>
          )}
        </div>

        {/* Accessibility */}
        <div className={modalStyles.fieldStack}>
          <span className={panelStyles.sectionLabel}>{translate(locale, 'settings.accessibility')}</span>
          <label className={modalStyles.checkboxLabel}>
            <input
              type="checkbox"
              checked={settings.reducedMotion}
              onChange={(e) => onUpdateSettings({ reducedMotion: e.target.checked })}
            />
            <span>{translate(locale, 'settings.reducedMotion')}</span>
          </label>
          <label className={modalStyles.checkboxLabel}>
            <input
              type="checkbox"
              checked={settings.colorblindMode === 'high_contrast'}
              onChange={(e) =>
                onUpdateSettings({
                  colorblindMode: e.target.checked ? 'high_contrast' : 'standard',
                })
              }
            />
            <span>{translate(locale, 'settings.colorblind')}</span>
          </label>
        </div>

        {/* Audio */}
        <div className={modalStyles.fieldStack}>
          <span className={panelStyles.sectionLabel}>{translate(locale, 'settings.audio')}</span>
          <label className={modalStyles.checkboxLabel}>
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })}
            />
            <span>{translate(locale, 'settings.soundEnabled')}</span>
          </label>

          <label className={modalStyles.sliderRow}>
            <span>{translate(locale, 'settings.ambientVol')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.ambientVolume}
              disabled={!settings.soundEnabled}
              className={modalStyles.rangeInput}
              onChange={(e) => onUpdateSettings({ ambientVolume: Number(e.target.value) })}
            />
          </label>

          <label className={modalStyles.sliderRow}>
            <span>{translate(locale, 'settings.sfxVol')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfxVolume}
              disabled={!settings.soundEnabled}
              className={modalStyles.rangeInput}
              onChange={(e) => onUpdateSettings({ sfxVolume: Number(e.target.value) })}
            />
          </label>
        </div>

        {/* HMR1 Save Export / Import */}
        <div className={modalStyles.fieldStack}>
          <span className={panelStyles.sectionLabel}>{translate(locale, 'settings.saveSection')}</span>
          <textarea
            className={modalStyles.saveTextarea}
            value={saveCode}
            onChange={(e) => {
              setSaveCode(e.target.value);
              setImportStatus('idle');
            }}
            placeholder={translate(locale, 'settings.importPlaceholder')}
            aria-label={translate(locale, 'settings.saveSection')}
          />
          <div className={panelStyles.btnRow}>
            <button type="button" className={panelStyles.btnSecondary} onClick={handleGenerateExport}>
              {translate(locale, 'settings.exportBtn')}
            </button>
            <button type="button" className={panelStyles.btnSecondary} onClick={handleCopy}>
              {copied ? translate(locale, 'settings.copied') : translate(locale, 'settings.copyBtn')}
            </button>
            <button type="button" className={panelStyles.btnPrimary} onClick={handleImport}>
              {translate(locale, 'settings.importBtn')}
            </button>
            <button
              type="button"
              className={panelStyles.btnDanger}
              onClick={() => setResetDialogOpen(true)}
            >
              {translate(locale, 'settings.resetBtn')}
            </button>
          </div>
          {importStatus === 'ok' && (
            <span className={modalStyles.statusMsgOk}>{translate(locale, 'settings.importOk')}</span>
          )}
          {importStatus === 'err' && (
            <span className={modalStyles.statusMsgErr}>{translate(locale, 'settings.importErr')}</span>
          )}
        </div>
      </ModalDialog>

      {/* Native <dialog> Reset Confirmation with autofocus on safe Cancel action */}
      <ModalDialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        title={translate(locale, 'settings.resetConfirmTitle')}
        closeLabel={translate(locale, 'settings.resetCancel')}
        lightDismiss={false}
        footer={
          <>
            <button
              type="button"
              className={panelStyles.btnDanger}
              onClick={() => {
                setResetDialogOpen(false);
                onResetNewGame();
                onClose();
              }}
            >
              {translate(locale, 'settings.resetConfirm')}
            </button>
            <button
              type="button"
              className={panelStyles.btnPrimary}
              onClick={() => setResetDialogOpen(false)}
              autoFocus
            >
              {translate(locale, 'settings.resetCancel')}
            </button>
          </>
        }
      >
        <p className={panelStyles.cardSubtitle}>{translate(locale, 'settings.resetConfirmBody')}</p>
      </ModalDialog>
    </>
  );
}
