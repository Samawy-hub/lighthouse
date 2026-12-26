import React, { useMemo } from 'react';
import { cairoDay } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import { TickIcon, WarnIcon } from '../parts/Icons.jsx';
import { Bar } from '../parts/Shapes.jsx';
import { formatClock } from '../parts/format.js';
import { canOfferRetry, buildListStatusColors } from '../parts/helpers.js';
import { StuckRow, openStuckWith, stuckNote } from './StuckList.jsx';
import './lower.css';

export default function Stuck({ active = false }) {
  const { now, data, status, team, books, signedOut, retry } = useModel();
  const today = cairoDay(now);

  const teamById = useMemo(
    () => new Map((Array.isArray(team) ? team : []).map((p) => [p.id, p])),
    [team],
  );

  const listStatusColors = useMemo(() => buildListStatusColors(data?.lists), [data?.lists]);

  const booksSt = status?.books;
  const svcSt = status?.services;
  const storeSt = status?.store;

  const note = stuckNote(books?.stuckGaps);
  const needed = [booksSt, svcSt, storeSt, ...(note ? [status?.projects] : [])];
  const isLoading =
    (books?.stuck == null || (note && books.stuck.length === 0)) &&
    needed.some((one) => one?.state === 'loading') &&
    needed.every((one) => one?.state !== 'failed');

  const isStale =
    Array.isArray(books?.stuck) &&
    ((booksSt?.state === 'failed' && booksSt?.at != null) ||
      (svcSt?.state === 'failed' && svcSt?.at != null));
  const staleAt = isStale
    ? Math.min(
        ...(booksSt?.state === 'failed' && booksSt.at != null ? [booksSt.at] : []),
        ...(svcSt?.state === 'failed' && svcSt.at != null ? [svcSt.at] : []),
      )
    : null;

  const sectionClass = `pn sb${active ? '' : ' off'}${isStale ? ' stale' : ''}`;

  if (isLoading) {
    return (
      <section className={sectionClass} aria-busy="true">
        <div className="ph2">
          <h2>Stuck books</h2>
          <span className="mut">?</span>
        </div>
        <div className="sk-rows">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="kg">
              <Bar width="65%" height={14} />
              <Bar width="42%" height={11} />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (books?.stuck == null) {
    const onlySvcFailed = svcSt?.state === 'failed' && booksSt?.state !== 'failed' && storeSt?.state !== 'failed';
    return (
      <section className={sectionClass}>
        <div className="ph2">
          <h2>Stuck books</h2>
          <span className="mut">?</span>
        </div>
        <div className="nil">
          <WarnIcon />
          <b>Stuck books didn&apos;t load</b>
          <p>
            {onlySvcFailed
              ? "Not known right now because services didn't load."
              : 'Not known right now.'}
          </p>
          {canOfferRetry(status, signedOut) ? (
            <button type="button" className="bt" data-try="1" onClick={retry}>
              Try again
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const stuck = books.stuck;
  const rows = stuck.slice(0, 5);

  return (
    <section className={sectionClass}>
      <div className="ph2">
        <h2>Stuck books</h2>
        <span className="mut">
          {stuck.length ? `${note ? '?' : stuck.length}, newest first` : note ? '?' : '0'}
          {staleAt != null ? ` · at ${formatClock(staleAt)}` : ''}
        </span>
      </div>

      {rows.map((item) => (
        <StuckRow
          key={item.task.id}
          item={item}
          teamById={teamById}
          listStatusColors={listStatusColors}
          today={today}
        />
      ))}

      {note && stuck.length > 0 ? <p className="mut sm sbn">{note}</p> : null}

      {note && stuck.length === 0 ? (
        <div className="nil">
          <WarnIcon />
          <b>Not known if a book is stuck</b>
          <p>{note}</p>
          {canOfferRetry(status, signedOut) ? (
            <button type="button" className="bt" data-try="1" onClick={retry}>
              Try again
            </button>
          ) : null}
        </div>
      ) : stuck.length === 0 ? (
        <div className="nil">
          <TickIcon />
          <b>Nothing is stuck</b>
          <p>Every book is inside its limit. You can change the limits in Settings.</p>
        </div>
      ) : null}

      {rows.length < stuck.length ? (
        <button
          type="button"
          className="more"
          data-more="1"
          onClick={() => openStuckWith({})}
        >
          See all{note ? '' : ` ${stuck.length}`}
        </button>
      ) : null}
    </section>
  );
}
