import React from 'react';

const STATUS_COLORS = {
  'in progress': ['#c9a800', '#1d1800'],
  qc: ['#0070e8', '#fff'],
  help: ['#7c3aed', '#fff'],
  sample: ['#5f55ee', '#fff'],
  'in execution': ['#5f55ee', '#fff'],
  'pending review': ['#d32f2f', '#fff'],
  paid: ['#b45309', '#fff'],
  'author review': ['#0a7a53', '#fff'],
  'in production': ['#475569', '#fff'],
  complete: ['#00753f', '#fff'],
  processing: ['#5f55ee', '#fff'],
  hold: ['#c4353b', '#fff'],
};

const ACTION_COLORS = {
  'Working on it': '#0091ff',
  'Ready for Review': '#0091ff',
  'Revisions Required': '#ffc53d',
  'Applying Revisions': '#0091ff',
  'Ready for Client': '#f76808',
  'Awaiting Client': '#ffeb3b',
  'Client Feedback Received': '#e5484d',
  'Applying Client Feedback': '#0091ff',
  Approved: '#30a46c',
  'On Hold': '#f76808',
  'Ready To Package': '#30a46c',
};

function contrastText(hex) {
  const m = typeof hex === 'string' && /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#1d1800' : '#fff';
}

export function statusColor(name, rawColor = null) {
  const key = String(name || '').trim().toLowerCase();
  if (STATUS_COLORS[key]) return STATUS_COLORS[key];
  if (typeof rawColor === 'string' && /^#[0-9a-f]{6}$/i.test(rawColor.trim())) {
    const bg = rawColor.trim();
    return [bg, contrastText(bg)];
  }
  return ['#64686f', '#fff'];
}

export function actionColor(name) {
  return ACTION_COLORS[name] || '#64686f';
}

export function StatusPill({ name, count = null, color = null }) {
  if (!name) return null;
  const [bg, fg] = statusColor(name, color);
  return (
    <span className={`st${fg === '#fff' ? '' : ' dk'}`} style={{ '--b': bg, '--f': fg }}>
      {name}
      {count != null ? <> <em>{count.toLocaleString('en')}</em></> : null}
    </span>
  );
}

export function ActionPill({ name, count = null }) {
  if (!name) return null;
  return (
    <span className="ac" style={{ '--b': actionColor(name) }}>
      {name}
      {count != null ? <em>{count}</em> : null}
    </span>
  );
}

export function StatePill({ label }) {
  return (
    <span className="pl">
      <span className="dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export default function Pill({ kind, name, count = null, color = null, label }) {
  if (kind === 'state') return <StatePill label={label ?? name} />;
  if (kind === 'action' || (!kind && ACTION_COLORS[name])) {
    return <ActionPill name={name} count={count} />;
  }
  return <StatusPill name={name} count={count} color={color} />;
}
