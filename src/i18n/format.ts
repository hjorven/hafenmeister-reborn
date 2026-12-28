import type { Locale } from '../types/state';

function getIntlLocale(locale: Locale): string {
  return locale === 'de' ? 'de-DE' : 'en-US';
}

/**
 * Format Euro currency compactly with locale-aware separators.
 * Examples:
 * - de: "€ 550", "€ 1,4k", "€ 8,5k", "€ 1,24M"
 * - en: "€550", "€1.4k", "€8.5k", "€1.24M"
 */
export function formatEur(amount: number, locale: Locale, options?: { signed?: boolean; exact?: boolean }): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const isZero = abs < 0.005;
  const sign = isZero
    ? ''
    : options?.signed
      ? safe > 0
        ? '+'
        : '−'
      : safe < 0
        ? '−'
        : '';
  const intlLocale = getIntlLocale(locale);
  const prefix = locale === 'de' ? '€\u00A0' : '€';

  if (options?.exact || abs < 1000) {
    const formatted = new Intl.NumberFormat(intlLocale, {
      maximumFractionDigits: abs < 10 && abs >= 0.05 && !Number.isInteger(abs) ? 1 : 0,
    }).format(isZero ? 0 : abs);
    return `${sign}${prefix}${formatted}`;
  }

  if (abs < 1_000_000) {
    const val = abs / 1000;
    const formatted = new Intl.NumberFormat(intlLocale, {
      minimumFractionDigits: val < 100 ? 1 : 0,
      maximumFractionDigits: val < 10 ? 2 : 1,
    }).format(val);
    return `${sign}${prefix}${formatted}k`;
  }

  if (abs < 1_000_000_000) {
    const val = abs / 1_000_000;
    const formatted = new Intl.NumberFormat(intlLocale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val);
    return `${sign}${prefix}${formatted}M`;
  }

  const val = abs / 1_000_000_000;
  const formatted = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
  return `${sign}${prefix}${formatted}B`;
}

/** Format Euro per minute rate. */
export function formatRate(perMin: number, locale: Locale, signed = true): string {
  return `${formatEur(perMin, locale, { signed })}/m`;
}

/** Format an operating expense (cost) per minute: always neutral €0/m or −€X/m, never +€0/m. */
export function formatExpenseRate(costPerMin: number, locale: Locale): string {
  const abs = Math.abs(Number.isFinite(costPerMin) ? costPerMin : 0);
  if (abs < 0.005) {
    return `${formatEur(0, locale, { signed: false })}/m`;
  }
  return `${formatEur(-abs, locale, { signed: true })}/m`;
}

/** Format decimal number cleanly for locale. */
export function formatDecimal(val: number, locale: Locale, digits = 1): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat(getIntlLocale(locale), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(safe);
}

/** Format percentage (0..1 -> "45%"). */
export function formatPct(ratio: number, locale: Locale, digits = 0): string {
  const safe = Number.isFinite(ratio) ? ratio : 0;
  return `${formatDecimal(safe * 100, locale, digits)}%`;
}

/** Format duration in seconds into compact maritime time (e.g., "42s", "3m 15s", "2h 10m"). */
export function formatDuration(seconds: number, locale: Locale): string {
  const sec = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (sec < 60) {
    return `${sec}${locale === 'de' ? ' s' : 's'}`;
  }
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

/** Format 12-minute diurnal cycle (0..720s) into 24-hour ship's clock "HH:MM". */
export function formatShipClock(dayTimeSec: number): string {
  const norm = ((dayTimeSec % 720) + 720) % 720;
  // 0s -> 06:00 (dawn), 180s -> 12:00 (noon), 360s -> 18:00 (dusk), 540s -> 00:00 (midnight)
  const totalMinutes = Math.floor(((norm / 720) * 1440 + 360) % 1440);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getDayPhaseKey(dayTimeSec: number): 'dawn' | 'day' | 'dusk' | 'night' {
  const norm = ((dayTimeSec % 720) + 720) % 720;
  // 0..90: 06:00-09:00 dawn; 90..330: 09:00-17:00 day; 330..450: 17:00-21:00 dusk; 450..720: 21:00-06:00 night
  if (norm < 90) return 'dawn';
  if (norm < 330) return 'day';
  if (norm < 450) return 'dusk';
  return 'night';
}
