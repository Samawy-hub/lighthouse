/** Shared look for at-risk levels (Phase 4). */
export const RISK_LEVEL_STYLE = {
  high: { label: 'High', color: 'var(--color-danger)', bg: 'var(--color-danger-subtle)' },
  medium: { label: 'Medium', color: 'var(--color-warning)', bg: 'var(--color-warning-subtle)' },
  low: { label: 'Low', color: 'var(--color-text-muted)', bg: 'var(--color-subtle-bg)' },
};

/** "5 min ago", "2 h ago" for the data age line. */
export function ageLabel(ms, now = Date.now()) {
  if (!ms) return 'not loaded yet';
  const min = Math.max(0, Math.round((now - ms) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
