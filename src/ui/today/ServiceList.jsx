import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cairoDay } from '../../rules/time.js';
import { cleanTitle } from '../../rules/services.js';
import { useModel } from '../useModel.js';
import { openList, closePanel } from '../route.js';
import Photo from '../parts/Photo.jsx';
import { ActionPill, StatusPill } from '../parts/Pill.jsx';
import Text from '../parts/Text.jsx';
import { ExtIcon, CalIcon, FindIcon, WarnIcon } from '../parts/Icons.jsx';
import { formatAgo, formatClock, formatDays, formatDue, formatNames } from '../parts/format.js';
import { matchesSearch } from './axis.js';
import { buildListStatusColors } from './helpers.js';
import { dayDiff, formatDateMonth, safeExternalUrl } from './StuckList.jsx';
import './lower.css';

export const STAGES = Object.freeze([
  ['work', 'In work', 'With the team', false, 'Nothing in work.'],
  ['send', 'Ready to send', 'Send it to the client', true, 'Nothing to send. Every finished service is with its client.'],
  ['client', 'With the client', 'Waiting for their answer', false, 'No client has anything to answer.'],
  ['reply', 'Client replied', 'Take the next step', true, 'No new replies.'],
]);

const RECORDING_STALE_MS = 3 * 3_600_000;
const EMPTY_SV_FILTER = Object.freeze({ q: '', kind: '', who: '', st: '' });

let pendingStage = null;

export function openServicesWith(stage = 'need') {
  pendingStage = stage;
  openList('services');
}

export function recordingStaleInfo(data, settings, now) {
  const jobs = data?.store?.jobs;
  if (!Array.isArray(jobs)) return null;
  const hidden = new Set(settings?.hiddenLists || []);
  const serviceKeys = new Set(
    (data?.store?.config?.lists || [])
      .filter((l) => l && l.kind === 'services' && l.key && !hidden.has(l.key))
      .map((l) => l.key),
  );
  if (serviceKeys.size === 0) return null;

  const actionJobs = jobs.filter(
    (j) =>
      j &&
      typeof j.name === 'string' &&
      j.name.startsWith('actions:') &&
      serviceKeys.has(j.name.slice('actions:'.length)),
  );
  const relevant = actionJobs.length > 0 ? actionJobs : jobs.filter((j) => !String(j?.name).startsWith('rule:'));
  const okTimes = relevant
    .map((j) => j?.last_ok)
    .filter((t) => typeof t === 'number' && Number.isFinite(t));

  if (okTimes.length === 0) {
    return { stale: true, lastOk: null };
  }
  const latestOk = Math.max(...okTimes);
  if (now - latestOk > RECORDING_STALE_MS) {
    return { stale: true, lastOk: latestOk };
  }
  return null;
}

export function RecordingNote({ rec, now }) {
  if (!rec || !rec.stale) return null;
  return (
    <div className="sv-rec" role="status">
      <WarnIcon />
      <span>
        {rec.lastOk != null
          ? `Waiting times may be out of date — last good recording run was ${formatAgo(rec.lastOk, now)} (at ${formatClock(rec.lastOk)}).`
          : "Waiting times haven't been recorded yet."}
      </span>
    </div>
  );
}

export function formatServiceWait(item, today) {
  if (item.since == null) return '?';
  const sinceDay = cairoDay(item.since);
  if (!item.exact) {
    return `since at least ${formatDateMonth(sinceDay)}`;
  }
  if (sinceDay === today) return 'Today';
  if (item.info?.days != null) {
    return item.info.days === 0 ? 'Today' : formatDays(item.info.days);
  }
  const diff = dayDiff(today, sinceDay);
  return diff == null || diff <= 0 ? 'Today' : formatDays(diff);
}

export const ServiceRow = React.memo(function ServiceRow({ item, showPill, teamById, listStatusColors, today }) {
  const task = item.task;
  const shownPeople = (item.people || []).filter((p) => p.shown);
  const firstShown = shownPeople[0] || null;
  const avatarPerson = firstShown
    ? teamById.get(firstShown.id) || { id: firstShown.id, name: firstShown.name || '', photo: null }
    : { name: item.nobody ? '?' : 'Hidden', photo: null };

  const whoText = item.nobody
    ? 'Nobody assigned'
    : shownPeople.length === 0
      ? 'Assigned to someone not shown'
      : formatNames(shownPeople.map((p) => p.name).filter(Boolean));

  const title = cleanTitle(task.name) || task.name;
  const clickupUrl = safeExternalUrl(task.url);
  const dueText = task.due ? formatDue(task.due, today, true) : '';
  const dueLate = Boolean(task.due && task.due <= today);
  const waitText = formatServiceWait(item, today);
  const statusColorHex =
    task.listKey && item.status
      ? listStatusColors.get(`${task.listKey}\0${item.status.toLowerCase()}`) || null
      : null;

  return (
    <li>
      <Photo person={avatarPerson} size={30} />
      <div>
        {clickupUrl ? (
          <a className="ti" href={clickupUrl} target="_blank" rel="noopener noreferrer">
            <Text className="tt" text={title} />
            <ExtIcon />
            <span className="vh">, open in ClickUp</span>
          </a>
        ) : (
          <Text className="tt" text={title} />
        )}
        <p>
          {item.kindName}, {whoText}
        </p>
        {showPill ? (
          <div className="ln">
            {item.action ? (
              <ActionPill name={item.action} />
            ) : item.status ? (
              <StatusPill name={item.status} color={statusColorHex} />
            ) : null}
          </div>
        ) : null}
        {dueText ? (
          <div className="mt">
            <span className={dueLate ? 'bad' : 'mut'}>
              <CalIcon />
              {dueText}
            </span>
          </div>
        ) : null}
      </div>
      <span className={item.info ? 'bad' : 'mut'}>{waitText}</span>
    </li>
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

export default function ServiceList({ onClose = closePanel }) {
  const { now, data, settings, team, books } = useModel();
  const isPhone = usePhoneNarrow();
  const today = cairoDay(now);

  const [stage] = useState(() => pendingStage ?? 'need');
  const [filter, setFilter] = useState(EMPTY_SV_FILTER);
  const searchRef = useRef(null);
  const listRef = useRef(null);

  // Cleared here and not while it is read: React may read it twice.
  useEffect(
    () => () => {
      pendingStage = null;
    },
    [],
  );

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [filter.q, filter.kind, filter.who, filter.st, stage]);

  const teamById = useMemo(
    () => new Map((Array.isArray(team) ? team : []).map((p) => [p.id, p])),
    [team],
  );

  const listStatusColors = useMemo(() => buildListStatusColors(data?.lists), [data?.lists]);

  const sv = books?.services || null;
  const stageKeys = stage === 'need' ? ['send', 'reply'] : [stage];

  const allItems = useMemo(() => {
    if (!sv) return [];
    return stageKeys.flatMap((k) => sv[k] || []);
  }, [sv, stage]);

  const filterOptions = useMemo(() => {
    const kindCounts = new Map();
    const whoCounts = new Map();
    const stCounts = new Map();
    let nobodyCount = 0;
    let hiddenCount = 0;

    for (const item of allItems) {
      if (item.kindName) kindCounts.set(item.kindName, (kindCounts.get(item.kindName) || 0) + 1);
      const stepVal = item.action || item.status || '';
      if (stepVal) stCounts.set(stepVal, (stCounts.get(stepVal) || 0) + 1);

      const shown = (item.people || []).filter((p) => p.shown);
      if (item.nobody) nobodyCount += 1;
      else if (shown.length === 0) hiddenCount += 1;
      else {
        for (const p of shown) whoCounts.set(p.id, (whoCounts.get(p.id) || 0) + 1);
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
      kinds: [...kindCounts.entries()],
      people,
      statuses: [...stCounts.entries()],
    };
  }, [allItems, team]);

  const matchesItem = (item) => {
    if (filter.kind && item.kindName !== filter.kind) return false;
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
    if (filter.st && (item.action || item.status || '') !== filter.st) return false;
    const q = filter.q.trim();
    if (q) {
      const shown = (item.people || []).filter((p) => p.shown);
      const whoFields = item.nobody
        ? ['Nobody assigned']
        : shown.length === 0
          ? ['Assigned to someone not shown']
          : shown.flatMap((p) => {
              const full = teamById.get(p.id)?.name;
              return full && full !== p.name ? [p.name, full] : [p.name];
            });
      const fields = [
        item.task.name,
        cleanTitle(item.task.name),
        item.kindName,
        ...whoFields,
        item.action,
        item.status,
        item.task.due ? formatDue(item.task.due, today, true) : '',
        ...(item.task.tags || []),
      ];
      if (!matchesSearch(q, fields)) return false;
    }
    return true;
  };

  const filteredByStage = useMemo(() => {
    if (!sv) return {};
    const out = {};
    for (const k of stageKeys) {
      out[k] = (sv[k] || []).filter(matchesItem);
    }
    return out;
  }, [sv, stage, filter, today, teamById]);

  const stageMeta = STAGES.find((x) => x[0] === stage);
  const headingBase =
    stage === 'need'
      ? 'Services that need us'
      : stageMeta
        ? stageMeta[1]
        : 'No Current Action';
  const totalCount = sv ? allItems.length : '?';
  const filteredTotal = stageKeys.reduce((sum, k) => sum + (filteredByStage[k]?.length || 0), 0);
  const hasFilters = Boolean(filter.q.trim() || filter.kind || filter.who || filter.st);
  const rec = recordingStaleInfo(data, settings, now);

  const clearFilters = () => {
    setFilter(EMPTY_SV_FILTER);
    searchRef.current?.focus();
  };

  return (
    <>
      <div className="sfh">
        <div className="rw2">
          <h2 id="tph">
            {headingBase}, {totalCount}
          </h2>
          <button type="button" className="bt" data-close="1" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="hint">Longest wait first.</p>
        <RecordingNote rec={rec} now={now} />

        {sv ? (
          <>
            <div className="sr">
              <FindIcon />
              <input
                ref={searchRef}
                id="svq"
                type="search"
                dir="auto"
                aria-label="Search services"
                placeholder="Book, person, service or action"
                value={filter.q}
                onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))}
              />
            </div>

            <div className="sfs sfs-sv">
              <select
                className="nm"
                id="svf-kind"
                aria-label="Service"
                value={filter.kind}
                onChange={(e) => setFilter((f) => ({ ...f, kind: e.target.value }))}
              >
                <option value="">{isPhone ? 'Service' : 'Any service'}</option>
                {filterOptions.kinds.map(([val, count]) => (
                  <option key={val} value={val}>
                    {val}, {count}
                  </option>
                ))}
              </select>

              <select
                className="nm"
                id="svf-who"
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
                id="svf-st"
                aria-label="Status or action"
                value={filter.st}
                onChange={(e) => setFilter((f) => ({ ...f, st: e.target.value }))}
              >
                <option value="">{isPhone ? 'Action' : 'Any action'}</option>
                {filterOptions.statuses.map(([val, count]) => (
                  <option key={val} value={val}>
                    {val}, {count}
                  </option>
                ))}
              </select>
            </div>

            <div className="rw2 sfn">
              <span className="sm mut" id="svn" role="status">
                {hasFilters
                  ? `${filteredTotal} of ${allItems.length} match`
                  : `${allItems.length} ${allItems.length === 1 ? 'service' : 'services'}`}
              </span>
              <button
                type="button"
                className="lk"
                hidden={!hasFilters}
                onClick={clearFilters}
              >
                Clear filters
              </button>
            </div>
          </>
        ) : null}
      </div>

      <div id="svl" ref={listRef} tabIndex={-1}>
        {!sv ? (
          <div className="nil">
            <WarnIcon />
            <b>Services didn&apos;t load</b>
            <p>Not known right now.</p>
          </div>
        ) : filteredTotal === 0 && hasFilters ? (
          <div className="nil">
            <b>No service matches</b>
            <p>Try fewer filters or another word.</p>
            <button type="button" className="bt" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        ) : stage === 'need' ? (
          stageKeys.map((k) => {
            const meta = STAGES.find((x) => x[0] === k);
            const list = filteredByStage[k] || [];
            return (
              <React.Fragment key={k}>
                <h3 className="gh3">
                  {meta[1]} <span className="mut">{list.length}</span>
                </h3>
                <ul className="sl">
                  {list.length > 0 ? (
                    list.map((item) => (
                      <ServiceRow
                        key={item.task.id}
                        item={item}
                        showPill={k !== 'send' && k !== 'client'}
                        teamById={teamById}
                        listStatusColors={listStatusColors}
                        today={today}
                      />
                    ))
                  ) : (
                    <li className="no">{meta[4]}</li>
                  )}
                </ul>
              </React.Fragment>
            );
          })
        ) : (
          <ul className="sl">
            {(filteredByStage[stage] || []).length > 0 ? (
              (filteredByStage[stage] || []).map((item) => (
                <ServiceRow
                  key={item.task.id}
                  item={item}
                  showPill={stage !== 'send' && stage !== 'client'}
                  teamById={teamById}
                  listStatusColors={listStatusColors}
                  today={today}
                />
              ))
            ) : (
              <li className="no">{stageMeta ? stageMeta[4] : 'No services without a Current Action.'}</li>
            )}
          </ul>
        )}
      </div>
    </>
  );
}
