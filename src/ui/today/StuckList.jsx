import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cairoDay } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import { openList, openPerson, closePanel } from '../route.js';
import Photo from '../parts/Photo.jsx';
import { StatusPill, ActionPill } from '../parts/Pill.jsx';
import Text from '../parts/Text.jsx';
import { SendIcon, ExtIcon, FlagIcon, CalIcon, FindIcon, WarnIcon } from '../parts/Icons.jsx';
import { formatDays, formatDue, formatNames } from '../parts/format.js';
import { matchesSearch } from './axis.js';
import { buildListStatusColors } from './helpers.js';
import './lower.css';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const PRIORITY_COLORS = {
  urgent: ['Urgent', 'var(--none)'],
  high: ['High', 'light-dark(#946200,#ffcc00)'],
  normal: ['Normal', 'var(--mut)'],
  low: ['Low', 'var(--mut)'],
};

const EMPTY_FILTER = Object.freeze({ q: '', who: '', pj: '', st: '', td: false });

let pendingFilter = null;

export function openStuckWith(initialFilter = {}) {
  pendingFilter = { ...EMPTY_FILTER, ...initialFilter };
  openList('stuck');
}

function consumePendingFilter() {
  const next = pendingFilter;
  pendingFilter = null;
  return next || EMPTY_FILTER;
}

export function dayNumber(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function dayDiff(laterDay, earlierDay) {
  const a = dayNumber(laterDay);
  const b = dayNumber(earlierDay);
  if (a == null || b == null) return null;
  return Math.round(a - b);
}

export function formatDateMonth(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return '?';
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

export function safeExternalUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

export function formatStatusOption(status) {
  const s = String(status || '').trim();
  if (!s) return '';
  if (s.toLowerCase() === 'qc') return 'QC';
  return s[0].toUpperCase() + s.slice(1);
}

function priorityInfo(raw) {
  if (!raw) return null;
  return PRIORITY_COLORS[String(raw).trim().toLowerCase()] || null;
}

function whyText(item, today) {
  const info = item.info;
  if (!info) return '';
  const isSvc = item.list?.kind === 'services';

  if (info.why === 'due') {
    const dueToday = item.task.due === today;
    if (isSvc) {
      const base = dueToday ? 'Project due today' : 'Past its project due date';
      return item.action ? `${base}, "${item.action}"` : base;
    }
    const statusNorm = String(item.status || '').trim().toLowerCase();
    if (statusNorm === 'help') {
      return dueToday ? 'Due today, waiting for help' : 'Past its due date, waiting for help';
    }
    if (item.status) {
      return dueToday
        ? `Due today, still in "${item.status}"`
        : `Past its due date, still in "${item.status}"`;
    }
    return dueToday ? 'Due today' : 'Past its due date';
  }

  let phrase = 'In this step';
  if (item.action === 'Ready for Client') phrase = 'Ready, but not sent to the client';
  else if (item.action === 'Awaiting Client') phrase = 'With the client';
  else if (item.action === 'Client Feedback Received' || item.action === 'Approved') {
    phrase = 'Client replied';
  }

  if (!item.exact && item.since != null) {
    return `${phrase} since at least ${formatDateMonth(cairoDay(item.since))}, limit is ${info.limit}`;
  }
  if (info.days != null) {
    return `${phrase} for ${formatDays(info.days)}, limit is ${info.limit}`;
  }
  return `${phrase}, limit is ${info.limit}`;
}

function stuckDurationText(stuckSince, today) {
  if (!stuckSince) return '';
  if (stuckSince === today) return 'Stuck today';
  const diff = dayDiff(today, stuckSince);
  if (diff == null || diff <= 0) return 'Stuck today';
  return `Stuck ${formatDays(diff)}`;
}

export const StuckRow = React.memo(function StuckRow({ item, teamById, listStatusColors, today }) {
  const task = item.task;
  const isSvc = item.list?.kind === 'services';
  const prio = priorityInfo(task.priority);
  const dueText = task.due ? formatDue(task.due, today, isSvc) : '';
  const dueLate = Boolean(task.due && task.due <= today);
  const tags = Array.isArray(task.tags) ? task.tags : [];
  const hasMeta = Boolean(prio || dueText || tags.length > 0);
  const statusColorHex =
    task.listKey && item.status
      ? listStatusColors.get(`${task.listKey}\0${item.status.toLowerCase()}`) || null
      : null;

  const shownPeople = (item.people || []).filter((p) => p.shown);
  const hasHiddenOnly = !item.nobody && shownPeople.length === 0;

  const activeTargets = shownPeople.filter((p) => teamById.get(p.id)?.state !== 'leave');
  const allShownOnLeave = shownPeople.length > 0 && activeTargets.length === 0;
  const targetLabel = formatNames(activeTargets.map((p) => p.name).filter(Boolean));
  const clickupUrl = safeExternalUrl(task.url);

  return (
    <div className="rw">
      <div>
        <Text className="tt" text={task.name} />
        <p className="pw">
          <span>{item.list?.name || ''}</span>
          <span>{whyText(item, today)}</span>
        </p>
        <div className="ln">
          {item.status ? <StatusPill name={item.status} color={statusColorHex} /> : null}
          {item.action ? <ActionPill name={item.action} /> : null}
          {hasMeta ? (
            <div className="mt">
              {prio ? (
                <span style={{ color: prio[1] }}>
                  <FlagIcon />
                  {prio[0]}
                </span>
              ) : null}
              {dueText ? (
                <span className={dueLate ? 'bad' : 'mut'}>
                  <CalIcon />
                  {dueText}
                </span>
              ) : null}
              {tags.map((tag) => (
                <Text key={tag} className="tag" text={tag} />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="who">
        {item.nobody ? (
          <span className="sm mut">Nobody assigned</span>
        ) : hasHiddenOnly ? (
          <span className="sm mut">Assigned to someone not shown</span>
        ) : (
          shownPeople.map((p) => {
            const personObj = teamById.get(p.id) || { id: p.id, name: p.name || '', photo: null };
            return (
              <button
                key={p.id}
                type="button"
                className="wh"
                data-open={p.id}
                onClick={() => openPerson(p.id)}
              >
                <Photo person={personObj} size={26} />
                <span>{p.name}</span>
              </button>
            );
          })
        )}
        <span className="sm mut">{stuckDurationText(item.info?.stuckSince, today)}</span>
      </div>

      <div className="do">
        {allShownOnLeave ? (
          <span className="sm mut">On leave</span>
        ) : activeTargets.length > 0 ? (
          <span data-mk={task.id}>
            <button
              type="button"
              className="bt ms"
              aria-disabled="true"
              title="Sending messages will be turned on in a later step"
              aria-label={`Message ${targetLabel} about ${task.name}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <SendIcon />
              Message
            </button>
          </span>
        ) : null}
        {clickupUrl ? (
          <a
            className="bt sq"
            href={clickupUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open in ClickUp"
            aria-label={`Open ${task.name} in ClickUp`}
          >
            <ExtIcon />
          </a>
        ) : null}
      </div>
    </div>
  );
});

function usePhoneNarrow() {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 640px)').matches : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(max-width: 640px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow;
}

export default function StuckList({ onClose = closePanel }) {
  const { now, data, team, books } = useModel();
  const isPhone = usePhoneNarrow();
  const today = cairoDay(now);

  const [filter, setFilter] = useState(consumePendingFilter);
  const searchRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [filter.q, filter.who, filter.pj, filter.st, filter.td]);

  const teamById = useMemo(
    () => new Map((Array.isArray(team) ? team : []).map((p) => [p.id, p])),
    [team],
  );

  const listStatusColors = useMemo(() => buildListStatusColors(data?.lists), [data?.lists]);

  const stuck = Array.isArray(books?.stuck) ? books.stuck : null;

  const filterOptions = useMemo(() => {
    if (!stuck) return { people: [], projects: [], statuses: [], stuckToday: 0 };
    const whoCounts = new Map();
    const pjCounts = new Map();
    const stCounts = new Map();
    let hiddenCount = 0;
    let nobodyCount = 0;
    let stuckToday = 0;

    for (const item of stuck) {
      if (item.info?.stuckSince === today) stuckToday += 1;

      const pj = item.list?.name || '';
      if (pj) pjCounts.set(pj, (pjCounts.get(pj) || 0) + 1);

      const st = String(item.status || '').trim().toLowerCase();
      if (st) stCounts.set(st, (stCounts.get(st) || 0) + 1);

      const shown = (item.people || []).filter((p) => p.shown);
      if (item.nobody) {
        nobodyCount += 1;
      } else if (shown.length === 0) {
        hiddenCount += 1;
      } else {
        for (const p of shown) {
          whoCounts.set(p.id, (whoCounts.get(p.id) || 0) + 1);
        }
      }
    }

    const people = [];
    for (const p of Array.isArray(team) ? team : []) {
      const c = whoCounts.get(p.id);
      if (c) people.push([p.id, p.name, c]);
    }
    if (hiddenCount > 0) people.push(['__hidden__', 'Assigned to someone not shown', hiddenCount]);
    if (nobodyCount > 0) people.push(['-', 'Nobody assigned', nobodyCount]);

    return {
      people,
      projects: [...pjCounts.entries()],
      statuses: [...stCounts.entries()],
      stuckToday,
    };
  }, [stuck, team, today]);

  const filtered = useMemo(() => {
    if (!stuck) return [];
    const q = filter.q.trim();
    return stuck.filter((item) => {
      if (filter.td && item.info?.stuckSince !== today) return false;
      if (filter.who) {
        const shown = (item.people || []).filter((p) => p.shown);
        if (filter.who === '-') {
          if (!item.nobody) return false;
        } else if (filter.who === '__hidden__') {
          if (item.nobody || shown.length > 0) return false;
        } else if (!shown.some((p) => p.id === filter.who)) {
          return false;
        }
      }
      if (filter.pj && item.list?.name !== filter.pj) return false;
      if (filter.st && String(item.status || '').trim().toLowerCase() !== filter.st) return false;
      if (q) {
        const shown = (item.people || []).filter((p) => p.shown);
        const assigneeFields = item.nobody
          ? ['Nobody assigned']
          : shown.length === 0
            ? ['Assigned to someone not shown']
            : shown.flatMap((p) => {
                const full = teamById.get(p.id)?.name;
                return full && full !== p.name ? [p.name, full] : [p.name];
              });
        const fields = [
          item.task.name,
          ...assigneeFields,
          item.list?.name,
          item.status,
          item.action,
          item.task.due ? formatDue(item.task.due, today, item.list?.kind === 'services') : '',
          item.task.priority,
          ...(item.task.tags || []),
        ];
        if (!matchesSearch(q, fields)) return false;
      }
      return true;
    });
  }, [stuck, filter, today, teamById]);

  const hasFilters = Boolean(
    filter.q.trim() || filter.who || filter.pj || filter.st || filter.td,
  );
  const total = stuck ? stuck.length : 0;
  const statusLine = !stuck
    ? 'Not known'
    : hasFilters
      ? `${filtered.length} of ${total} match`
      : `${total} ${total === 1 ? 'book' : 'books'}, newest first`;

  const clearFilters = () => {
    setFilter(EMPTY_FILTER);
    searchRef.current?.focus();
  };

  const todayButton = (
    <button
      type="button"
      className="tdy"
      data-std="1"
      aria-pressed={filter.td}
      onClick={() => setFilter((f) => ({ ...f, td: !f.td }))}
    >
      Stuck today <em>{filterOptions.stuckToday}</em>
    </button>
  );

  return (
    <>
      <div className="sfh">
        <div className="rw2">
          <h2 id="tph">Stuck books</h2>
          <button type="button" className="bt" data-close="1" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="sr">
          <FindIcon />
          <input
            ref={searchRef}
            id="sq"
            type="search"
            dir="auto"
            aria-label="Search stuck books"
            placeholder="Book, person, project, step or tag"
            value={filter.q}
            onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))}
          />
        </div>

        <div className="sfs">
          <select
            className="nm"
            id="sf-who"
            data-sf="who"
            aria-label="Person"
            value={filter.who}
            onChange={(e) => setFilter((f) => ({ ...f, who: e.target.value }))}
          >
            <option value="">{isPhone ? 'Person' : 'Any person'}</option>
            {filterOptions.people.map(([val, label, count]) => (
              <option key={val} value={val}>
                {label}, {count}
              </option>
            ))}
          </select>

          <select
            className="nm"
            id="sf-pj"
            data-sf="pj"
            aria-label="Project"
            value={filter.pj}
            onChange={(e) => setFilter((f) => ({ ...f, pj: e.target.value }))}
          >
            <option value="">{isPhone ? 'Project' : 'Any project'}</option>
            {filterOptions.projects.map(([val, count]) => (
              <option key={val} value={val}>
                {val}, {count}
              </option>
            ))}
          </select>

          <select
            className="nm"
            id="sf-st"
            data-sf="st"
            aria-label="Step"
            value={filter.st}
            onChange={(e) => setFilter((f) => ({ ...f, st: e.target.value }))}
          >
            <option value="">{isPhone ? 'Step' : 'Any step'}</option>
            {filterOptions.statuses.map(([val, count]) => (
              <option key={val} value={val}>
                {formatStatusOption(val)}, {count}
              </option>
            ))}
          </select>

          {todayButton}
        </div>

        <div className="rw2 sfn">
          <span className="ln">
            {todayButton}
            <span className="sm mut" id="sn" role="status">
              {statusLine}
            </span>
          </span>
          <button
            type="button"
            className="lk"
            data-sclr="1"
            hidden={!hasFilters}
            onClick={clearFilters}
          >
            Clear filters
          </button>
        </div>
      </div>

      <div id="sl" ref={listRef} tabIndex={-1}>
        {!stuck ? (
          <div className="nil">
            <WarnIcon />
            <b>Stuck books didn&apos;t load</b>
            <p>Not known right now.</p>
          </div>
        ) : filtered.length > 0 ? (
          filtered.map((item) => (
            <StuckRow
              key={item.task.id}
              item={item}
              teamById={teamById}
              listStatusColors={listStatusColors}
              today={today}
            />
          ))
        ) : (
          <div className="nil">
            <b>No stuck book matches</b>
            <p>Try fewer filters or another word.</p>
            <button type="button" className="bt" data-sclr="1" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        )}
      </div>
    </>
  );
}
