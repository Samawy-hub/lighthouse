import { cairoDay } from '../../rules/time.js';
import { formatDayShort, formatDays, formatNames } from '../parts/format.js';

export const dayMonth = (day) => formatDayShort(day).split(' ').slice(1).join(' ');

export function leaveName(leave) {
  return leave.home ? 'Home' : leave.type || 'Leave';
}

export function leaveColor(leave) {
  if (leave.home) return 'var(--home)';
  return leaveName(leave).trim().toLowerCase() === 'sick' ? 'var(--sick)' : 'var(--leave)';
}

export function crowdText({ people, day, allDays, waiting }, teamSize) {
  if (people < 2) return null;
  const when = allDays ? `on all ${allDays} days` : `on ${formatDayShort(day)}`;
  const all = waiting > 2 ? ` all ${waiting}` : waiting > 1 ? ' both' : '';
  return `${people} of ${teamSize} off ${when} if you approve${all}`;
}

export function othersText(offNames, askedNames, oneDay) {
  const out = [];
  if (offNames.length > 0) {
    out.push(`${formatNames(offNames)} ${offNames.length > 1 ? 'are' : 'is'} already off then.`);
  }
  if (askedNames.length > 0) {
    out.push(`${formatNames(askedNames)} also asked for ${oneDay ? 'this day' : 'one of these days'}.`);
  }
  return out.join(' ');
}

export function balanceText({ leave, before, after, lost, saves }, thisYear) {
  const kind = after.kind === 'sick' ? 'sick ' : '';
  const year = leave.from.slice(0, 4);
  const when = year === thisYear ? 'now' : `in ${year}`;
  const left = `${before} ${kind}${before === 1 ? 'day' : 'days'} left ${when}, ${after.left} after this.`;
  if (lost === null) return left;
  if (lost === 0) return `${left} None are lost on 31 Dec.`;

  let saving = '';
  if (saves > 0) {
    const what = saves < lost ? saves : lost === 1 ? 'it' : 'all of them';
    saving = `, approving saves ${what}`;
  }
  return `${left} ${formatDays(lost)} ${lost === 1 ? 'is' : 'are'} lost on 31 Dec${saving}.`;
}

export function askedText(filedAt, today) {
  if (filedAt == null) return null;
  const day = cairoDay(filedAt);
  return `Asked ${day === today ? 'today' : formatDayShort(day)}`;
}

/** What a broken request misses, in words. */
export function missingText(leave) {
  const out = [];
  if (leave.user == null) out.push('Nobody is assigned.');
  if (!leave.from) out.push('No start date.');
  else if (leave.to && leave.to < leave.from) out.push('It ends before it starts.');
  return out.join(' ');
}
