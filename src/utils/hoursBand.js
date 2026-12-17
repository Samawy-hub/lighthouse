/**
 * Hours band
 *
 * The team works between a minimum and a maximum number of hours a day
 * (Settings -> Schedule). Tracked time is classified against that band:
 *   - under:    below min x days
 *   - onTarget: between min x days and max x days (inclusive)
 *   - over:     above max x days (overtime)
 */

export const DEFAULT_MIN_DAILY_HOURS = 6;
export const DEFAULT_MAX_DAILY_HOURS = 6.5;

// Tolerance so that 6.5 tracked from rounded entries is not counted as overtime.
const EPSILON = 1e-6;

const isPositive = (value) => Number.isFinite(value) && value > 0;

/**
 * Read the daily hours band from schedule settings.
 * Older settings only have dailyTargetHours; it is treated as the maximum.
 *
 * @param {Object} [schedule] - settings.schedule
 * @returns {{ min: number, max: number }}
 */
export function getHoursBand(schedule = {}) {
  const s = schedule || {};
  const max = isPositive(s.maxDailyHours)
    ? s.maxDailyHours
    : isPositive(s.dailyTargetHours)
      ? s.dailyTargetHours
      : DEFAULT_MAX_DAILY_HOURS;
  const rawMin = isPositive(s.minDailyHours) ? s.minDailyHours : Math.min(DEFAULT_MIN_DAILY_HOURS, max);
  return { min: Math.min(rawMin, max), max };
}

/**
 * Classify tracked hours against the band for a number of working days.
 *
 * @param {number} tracked - tracked hours in the range
 * @param {{min:number,max:number}} band
 * @param {number} [days=1] - available working days (after leave)
 * @returns {'under'|'onTarget'|'over'|'none'} 'none' when no working days are available
 */
export function classifyHours(tracked, band, days = 1) {
  const hours = Number.isFinite(tracked) ? tracked : 0;
  const d = Number.isFinite(days) && days >= 0 ? days : 1;
  if (d === 0) return hours > EPSILON ? 'over' : 'none';
  const minTarget = band.min * d;
  const maxTarget = band.max * d;
  if (hours > maxTarget + EPSILON) return 'over';
  if (hours + EPSILON >= minTarget) return 'onTarget';
  return 'under';
}

/**
 * Band targets for a range.
 * @returns {{ minTarget: number, maxTarget: number }}
 */
export function bandTargets(band, days = 1) {
  const d = Number.isFinite(days) && days >= 0 ? days : 1;
  return { minTarget: band.min * d, maxTarget: band.max * d };
}

/** CSS color for a band state. */
export function hoursBandColor(state) {
  switch (state) {
    case 'over':
      return 'var(--color-overtime)';
    case 'onTarget':
      return 'var(--color-success)';
    case 'under':
      return 'var(--color-warning)';
    default:
      return 'var(--color-text-muted)';
  }
}

/** Short label for a band state. */
export function hoursBandLabel(state) {
  switch (state) {
    case 'over':
      return 'Overtime';
    case 'onTarget':
      return 'On target';
    case 'under':
      return 'Under target';
    default:
      return 'No working day';
  }
}

/** Format a band like "6h-6.5h" (or "6.5h" when min equals max). */
export function formatBand(band, days = 1) {
  const { minTarget, maxTarget } = bandTargets(band, days);
  const fmt = (h) => `${Math.round(h * 100) / 100}h`;
  return minTarget === maxTarget ? fmt(maxTarget) : `${fmt(minTarget)}-${fmt(maxTarget)}`;
}

/**
 * Band state for a synced member over `days` working days.
 * Works with members cached before the band existed (target only).
 */
export function memberHoursBand(member = {}, days = 1) {
  const band = getHoursBand({ minDailyHours: member.minTarget, maxDailyHours: member.target });
  const tracked = Number.isFinite(member.tracked) ? member.tracked : 0;
  const { minTarget, maxTarget } = bandTargets(band, days);
  return {
    band,
    state: classifyHours(tracked, band, days),
    minTarget,
    maxTarget,
    percentOfMax: maxTarget > 0 ? (tracked / maxTarget) * 100 : 0,
  };
}
