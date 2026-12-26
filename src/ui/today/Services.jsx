import React, { useMemo, useState } from 'react';
import { cairoDay } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import { WarnIcon } from '../parts/Icons.jsx';
import { Bar } from '../parts/Shapes.jsx';
import { formatClock } from '../parts/format.js';
import { canOfferRetry, buildListStatusColors } from '../parts/helpers.js';
import {
  STAGES,
  ServiceRow,
  RecordingNote,
  recordingStaleInfo,
  openServicesWith,
} from './ServiceList.jsx';
import './lower.css';

export default function Services({ active = false }) {
  const { now, data, status, settings, team, books, signedOut, retry } = useModel();
  const [activeStage, setActiveStage] = useState('send');
  const today = cairoDay(now);

  const teamById = useMemo(
    () => new Map((Array.isArray(team) ? team : []).map((p) => [p.id, p])),
    [team],
  );

  const listStatusColors = useMemo(() => buildListStatusColors(data?.lists), [data?.lists]);

  const svcSt = status?.services;
  const storeSt = status?.store;
  const isLoading =
    books?.services == null &&
    (svcSt?.state === 'loading' || storeSt?.state === 'loading') &&
    svcSt?.state !== 'failed' &&
    storeSt?.state !== 'failed';

  const isStale = books?.services != null && svcSt?.state === 'failed' && svcSt?.at != null;
  const sectionClass = `pn svs${active ? '' : ' off'}${isStale ? ' stale' : ''}`;

  if (isLoading) {
    return (
      <section className={sectionClass} id="svs" aria-busy="true">
        <div className="ph2">
          <h2>Services</h2>
          <span className="mut">?</span>
        </div>
        <div className="sk-rows">
          <Bar width="40%" height={14} />
          <Bar width="100%" height={68} />
        </div>
      </section>
    );
  }

  if (books?.services == null) {
    const othersOk = Object.entries(status || {}).some(
      ([k, s]) => k !== 'services' && s?.state === 'ok',
    );
    return (
      <section className={sectionClass} id="svs">
        <div className="ph2">
          <h2>Services</h2>
          <span className="mut">?</span>
        </div>
        <div className="nil">
          <WarnIcon />
          <b>Services didn&apos;t load</b>
          <p>
            {othersOk
              ? 'Not known right now. ClickUp answered for everything else, so the rest of the page is up to date.'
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

  const sv = books.services;
  const totalOpen =
    sv.work.length + sv.send.length + sv.client.length + sv.reply.length + sv.none.length;
  const rec = recordingStaleInfo(data, settings, now);

  const handleStageClick = (stageKey) => {
    const isNarrow =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(max-width: 1080px)').matches
        : false;
    if (isNarrow) {
      setActiveStage(stageKey);
    } else {
      openServicesWith(stageKey);
    }
  };

  return (
    <section className={sectionClass} id="svs">
      <div className="ph2">
        <h2>Services</h2>
        <span className="mut">
          {totalOpen} {totalOpen === 1 ? 'service' : 'services'} open, {sv.notStarted} not started,{' '}
          {sv.hold} on hold
          {isStale ? ` · at ${formatClock(svcSt.at)}` : ''}
        </span>
      </div>

      <RecordingNote rec={rec} now={now} />

      <div className="sgs">
        {STAGES.map(([key, label, desc, ourTurn, emptyMsg]) => {
          const list = sv[key] || [];
          const stuckInStage = list.filter((item) => item.info !== null).length;
          const maxVisible = key === 'work' || key === 'reply' ? 4 : 5;
          const isOn = activeStage === key;

          return (
            <div key={key} className={`sgc${isOn ? ' on' : ''}`}>
              <button
                type="button"
                className={`sh2${ourTurn && list.length > 0 ? ' we' : ''}`}
                data-sg={key}
                onClick={() => handleStageClick(key)}
              >
                <b>{list.length}</b>
                <span>
                  <strong>{label}</strong>
                  <span>
                    {ourTurn && list.length > 0 ? (
                      <>
                        <b>Our turn.</b>{' '}
                      </>
                    ) : null}
                    {desc}
                  </span>
                </span>
                {stuckInStage > 0 ? <em>{books.stuckGaps?.projects ? 'at least ' : ''}{stuckInStage} stuck</em> : null}
              </button>

              <div className="sl">
                <ul>
                  {list.length > 0 ? (
                    list.slice(0, maxVisible).map((item) => (
                      <ServiceRow
                        key={item.task.id}
                        item={item}
                        showPill={maxVisible === 4}
                        teamById={teamById}
                        listStatusColors={listStatusColors}
                        today={today}
                      />
                    ))
                  ) : (
                    <li className="no">{emptyMsg}</li>
                  )}
                </ul>

                {list.length > maxVisible ? (
                  <button
                    type="button"
                    className="more"
                    data-sa={key}
                    onClick={() => openServicesWith(key)}
                  >
                    See all {list.length}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {sv.none.length > 0 ? (
        <div className="svn">
          <p>
            {sv.none.length} {sv.none.length === 1 ? 'service has' : 'services have'} no Current
            Action, so it isn&apos;t clear whose turn it is.
          </p>
          <button
            type="button"
            className="bt"
            data-sa="none"
            onClick={() => openServicesWith('none')}
          >
            See them
          </button>
        </div>
      ) : null}
    </section>
  );
}
