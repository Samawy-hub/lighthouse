import React, { useMemo } from 'react';
import { cairoDay, weekday } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import { StatusPill, statusColor } from '../parts/Pill.jsx';
import { WarnIcon } from '../parts/Icons.jsx';
import { Bar } from '../parts/Shapes.jsx';
import { formatClock, formatDateMonth } from '../parts/format.js';
import { canOfferRetry } from '../parts/helpers.js';
import { openStuckWith, dayDiff } from './StuckList.jsx';
import './lower.css';

const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatCountedDay(day, today) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const diff = dayDiff(today, day);
  if (diff != null && diff >= 0 && diff < 7) {
    return `counted ${DAYS_LONG[weekday(day)]}`;
  }
  return `counted ${formatDateMonth(day)}`;
}

export default function Projects({ active = false }) {
  const { now, status, books, signedOut, retry } = useModel();
  const today = cairoDay(now);

  const stuckByKeyStatus = useMemo(() => {
    const map = new Map();
    for (const item of books?.stuck || []) {
      const k = `${item.list?.key || ''}\0${String(item.status || '').trim().toLowerCase()}`;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [books?.stuck]);

  const storeSt = status?.store;
  const booksSt = status?.books;
  const projSt = status?.projects;

  const isLoading =
    books?.projects == null &&
    storeSt?.state === 'loading';

  const isStale =
    Array.isArray(books?.projects) &&
    ((booksSt?.state === 'failed' && booksSt?.at != null) ||
      (projSt?.state === 'failed' && projSt?.at != null));
  const staleAt = isStale
    ? Math.min(
        ...(booksSt?.state === 'failed' && booksSt.at != null ? [booksSt.at] : []),
        ...(projSt?.state === 'failed' && projSt.at != null ? [projSt.at] : []),
      )
    : null;

  const sectionClass = `pn pjs${active ? '' : ' off'}${isStale ? ' stale' : ''}`;

  if (isLoading) {
    return (
      <section className={sectionClass} aria-busy="true">
        <div className="ph2">
          <h2>Projects</h2>
          <span className="mut">?</span>
        </div>
        <div className="sk-rows">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="kg">
              <Bar width="50%" height={14} />
              <Bar width="100%" height={8} />
              <Bar width="75%" height={20} />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (!Array.isArray(books?.projects)) {
    return (
      <section className={sectionClass}>
        <div className="ph2">
          <h2>Projects</h2>
          <span className="mut">?</span>
        </div>
        <div className="nil">
          <WarnIcon />
          <b>Projects didn&apos;t load</b>
          <p>Not known right now.</p>
          {canOfferRetry(status, signedOut) ? (
            <button type="button" className="bt" data-try="1" onClick={retry}>
              Try again
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const projects = books.projects;
  const stuck = Array.isArray(books.stuck) ? books.stuck : null;
  const gaps = books.stuckGaps; // the times are of the books here, the projects give the due dates of services
  const isHereAtLeast = gaps?.times > 0;
  const totalStuck = stuck ? stuck.length : 0;
  const svcStuck = stuck ? stuck.filter((item) => item.list?.kind === 'services').length : 0;
  const hereStuck = totalStuck - svcStuck;

  let inServices = '.';
  if (svcStuck > 0) {
    inServices = gaps
      ? `. ${gaps.projects ? 'At least ' : ''}${svcStuck} more ${svcStuck === 1 ? 'is' : 'are'} in Services.`
      : `. The other ${svcStuck} of ${totalStuck} are in Services.`;
  } else if (gaps?.projects) {
    inServices = '. Stuck services are not known right now.';
  }

  return (
    <section className={sectionClass}>
      <div className="ph2">
        <h2>Projects</h2>
        <span className="mut">
          {projects.length}
          {staleAt != null ? ` · at ${formatClock(staleAt)}` : ''}
        </span>
      </div>

      {projects.map((p) => {
        const isCountsOnly = p.list.kind === 'counts';
        const srcStatus = p.list.kind === 'projects' ? projSt : booksSt;
        const openLoaded = p.open != null && Array.isArray(p.byStatus);
        const openLabel = isCountsOnly
          ? 'Counts only'
          : openLoaded
            ? p.list.kind === 'projects'
              ? `${p.open} ${p.open === 1 ? 'project' : 'projects'} open`
              : `${p.open} open`
            : srcStatus?.state === 'loading' && srcStatus?.at == null
              ? '? · Loading'
              : '? · Not known';

        return (
          <div key={p.list.key} className="pj">
            <div className="rw2">
              <h3>{p.list.name}</h3>
              <span className="mut sm">{openLabel}</span>
            </div>

            {!isCountsOnly && openLoaded && p.open > 0 && p.byStatus.length > 0 ? (
              <div className="mx" aria-hidden="true">
                {p.byStatus.map((s) => (
                  <i
                    key={s.status}
                    style={{
                      flex: `${s.count / p.open} 0 5px`,
                      background: statusColor(s.status, s.color)[0],
                    }}
                  />
                ))}
              </div>
            ) : null}

            <div className="ps">
              {(p.waiting || []).map((w) => {
                const countLabel = w.count != null ? w.count : '?';
                const countedText = w.count != null && w.day ? formatCountedDay(w.day, today) : '';
                return (
                  <span key={`w-${w.status}`}>
                    <StatusPill name={w.status} count={countLabel} />
                    {countedText ? (
                      <span className="mut sm">{countedText}</span>
                    ) : w.count == null ? (
                      <span className="mut sm">Not known</span>
                    ) : null}
                  </span>
                );
              })}

              {!isCountsOnly && openLoaded
                ? p.byStatus.map((s) => {
                    const normStatus = String(s.status || '').trim().toLowerCase();
                    const stuckCount =
                      p.list.kind === 'books'
                        ? stuckByKeyStatus.get(`${p.list.key}\0${normStatus}`) || 0
                        : 0;
                    if (stuckCount > 0) {
                      return (
                        <button
                          key={s.status}
                          type="button"
                          data-cut={`${p.list.name}|${normStatus}`}
                          onClick={() => openStuckWith({ pj: p.list.name, st: normStatus })}
                        >
                          <StatusPill name={s.status} count={s.count} color={s.color} />
                          <small>{isHereAtLeast ? 'at least ' : ''}{stuckCount} stuck</small>
                        </button>
                      );
                    }
                    return (
                      <span key={s.status}>
                        <StatusPill name={s.status} count={s.count} color={s.color} />
                      </span>
                    );
                  })
                : null}
            </div>
          </div>
        );
      })}

      {stuck && totalStuck > 0 ? (
        <p className="pjn">
          {isHereAtLeast ? 'At least ' : ''}
          {hereStuck} {hereStuck === 1 ? 'book is' : 'books are'} stuck here
          {inServices}
        </p>
      ) : stuck == null && status?.services?.state === 'failed' ? (
        <p className="pjn">Stuck services are not known right now.</p>
      ) : null}
    </section>
  );
}
