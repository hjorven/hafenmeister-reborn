import type { Locale } from '../types/state';
import { DE_STRINGS, type I18nKey } from './de';
import { EN_STRINGS } from './en';

export type { I18nKey };
export {
  formatEur,
  formatRate,
  formatExpenseRate,
  formatDecimal,
  formatPct,
  formatDuration,
  formatShipClock,
  getDayPhaseKey,
} from './format';

const DICTIONARIES: Record<Locale, Record<I18nKey, string>> = {
  de: DE_STRINGS,
  en: EN_STRINGS,
};

/** Detect browser default locale (German if browser starts with 'de', else English). */
export function detectBrowserLocale(): Locale {
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
  }
  return 'en';
}

/** Translate key with optional `{placeholder}` interpolation. */
export function translate(
  locale: Locale,
  key: I18nKey | string,
  params?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[locale] ?? EN_STRINGS;
  const fallback = EN_STRINGS;
  const template =
    (dict as Record<string, string>)[key] ??
    (fallback as Record<string, string>)[key] ??
    key;

  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const val = params[name];
    return val !== undefined ? String(val) : `{${name}}`;
  });
}

export function createTranslator(locale: Locale) {
  return (key: I18nKey | string, params?: Record<string, string | number>) =>
    translate(locale, key, params);
}
