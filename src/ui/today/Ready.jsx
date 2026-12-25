/** The messages the standing rules prepared for the lead to send, and what became of the rules today. */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { missedRules, preparedMessages, whyNotNow } from '../../model/team.js';
import { ruleDue, ruleSubject } from '../../rules/standing.js';
import { cairoDay } from '../../rules/time.js';
import { offProps, SkipButton } from '../parts/Compose.jsx';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { CalIcon, SendIcon } from '../parts/Icons.jsx';
import { clockFromMinutes, formatDayShort, formatHM } from '../parts/format.js';
import { langOf } from '../parts/helpers.js';
import {
  isTrialDay, lastRuleMessage, PAGE_RULES, queueFrom, RULE_NAMES, RULE_REASONS, ruleAction, ruleTrouble, useWriting,
} from '../parts/writing.js';
import { readDraft, saveDraft } from '../person/draft.js';
import { navigate } from '../route.js';
import { useModel } from '../useModel.js';

const MAX_TEXT = 2000; // the server refuses more

function aboutText({ rule }, person, settings, now) {
  if (rule === 'seen') return 'Not started today';
  if (rule === 'unexplained') return `No hours, no leave on ${formatDayShort(ruleSubject(rule, cairoDay(now), settings))}`;
  if (rule === 'behind') return `${formatHM(person.week.behind)} behind this week`;
  return 'Stuck today:';
}

const Titles = ({ books = [] }) =>
  books.map(({ task }) => <Text key={task.id} className="tag" text={task.name} />);

function Message({ item, person, onSkipped }) {
  const { data } = useModel();
  const { now, settings, off, outbox } = useWriting();
  const { rule, user } = item;
  const draftKey = `${user}|${rule}|${cairoDay(now)}`;
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [isEditing, setIsEditing] = useState(false);
  const boxRef = useRef(null);
  const last = lastRuleMessage(outbox, rule, user, now);
  const why = item.why ?? (last?.state === 'unknown' ? 'unknown' : last?.why);
  const isTrial = isTrialDay(rule, data.store, now);
  const isGoing = last?.state === 'waiting' || last?.state === 'calling';
  const text = draft ?? item.text;

  useEffect(() => {
    if (isEditing) boxRef.current?.focus({ preventScroll: true });
  }, [isEditing]);

  const send = (event) => {
    if (off) return;
    if (!text.trim()) {
      setIsEditing(true);
      boxRef.current?.focus({ preventScroll: true });
      return;
    }
    const after = draft === null ? {} : { draft: draftKey };
    queueFrom(event, [ruleAction(person, rule, text.trim(), { store: data.store, settings, now }, after)]);
  };

  return (
    <div className="rq" data-rm={`${rule}|${user}`}>
      <Photo person={person} size={40} />
      <div>
        <b>{person.name}</b>
        <span className="ln sm">
          <span>{aboutText(item, person, settings, now)}</span>
          <Titles books={item.books} />
        </span>
        {isTrial ? <p>To you only today</p> : null}
        {why ? (
          <p className="warn cnt">{RULE_REASONS[why] ?? RULE_REASONS.failed}</p>
        ) : isEditing && !isGoing ? (
          <textarea
            ref={boxRef}
            rows={4}
            dir="auto"
            maxLength={MAX_TEXT}
            aria-label={`Message to ${person.name}`}
            value={text}
            onChange={(event) => {
              setDraft(event.target.value);
              saveDraft(draftKey, event.target.value);
            }}
          />
        ) : (
          <p className="rmt" dir="auto" lang={langOf(text)}>
            {text}
          </p>
        )}
      </div>
      <div className="act">
        {isGoing ? (
          <span className="bt wt">Sending…</span>
        ) : (
          <>
            {why === 'form' ? (
              <button type="button" className="bt" onClick={() => navigate('/settings')}>
                Open Settings
              </button>
            ) : null}
            {why ? null : (
              <>
                <button
                  type="button"
                  className="bt go"
                  aria-label={isTrial ? `Send to you only, about ${person.name}` : `Send to ${person.name}`}
                  {...offProps(off)}
                  onClick={send}
                >
                  <SendIcon />
                  Send
                </button>
                {isEditing ? null : (
                  <button
                    type="button"
                    className="bt"
                    aria-label={`Edit the text to ${person.name}`}
                    onClick={() => setIsEditing(true)}
                  >
                    Edit
                  </button>
                )}
              </>
            )}
            <SkipButton person={person} rule={rule} label={`Skip ${person.name} today for this rule`} onDone={onSkipped}>
              Skip
            </SkipButton>
          </>
        )}
      </div>
    </div>
  );
}

/** A stuck book of two people. It goes to nobody until the lead says to whom. */
function ChooseWho({ item, teamById, onChoose }) {
  const { data } = useModel();
  const { now, settings, outbox } = useWriting();
  const [book] = item.books;
  const people = book.people.map(({ id }) => ({
    person: teamById.get(id),
    why: whyNotNow(item.rule, id, data, settings, now) ?? (lastRuleMessage(outbox, item.rule, id, now) ? 'today' : null),
  }));

  return (
    <div className="rq">
      <span className="cico">
        <CalIcon />
      </span>
      <div>
        <Text as="b" text={book.task.name} />
        <p>Stuck today, and {book.people.length > 1 ? 'more than one person has' : 'someone who is away also has'} it</p>
        {people.filter(({ why }) => why).map(({ person, why }) => (
          <p key={person.id}>
            {person.name}: {RULE_REASONS[why === 'sent' ? 'today' : why]}
          </p>
        ))}
      </div>
      <div className="act ask" role="group" aria-label={`Choose who gets the message about ${book.task.name}`}>
        <span className="sm mut">Choose who</span>
        {people.map(({ person, why }) => (
          <button
            key={person.id}
            type="button"
            className="bt"
            {...offProps(why ? RULE_REASONS[why === 'sent' ? 'today' : why] : null)}
            onClick={() => {
              if (!why) onChoose(book.task.id, person.id);
            }}
          >
            <Photo person={person} size={22} />
            {person.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Ready() {
  const { now, data, status, settings, team, books } = useModel();
  const { outbox } = useWriting();
  const [chosen, setChosen] = useState({}); // shared book → who gets the message
  const justChosen = useRef(null);
  const boxRef = useRef(null);

  // With one person left on it, a shared book joins the other books of that person.
  const chosenBooks = useMemo(() => {
    if (!books?.stuck) return books;
    const stuck = books.stuck.map((item) => {
      const user = chosen[item.task.id];
      return user ? { ...item, people: item.people.filter(({ id }) => id === user) } : item;
    });
    return { ...books, stuck };
  }, [books, chosen]);
  const all = useMemo(
    () => preparedMessages(team, chosenBooks, data, settings, now),
    [team, chosenBooks, data, settings, now],
  );
  const missed = useMemo(() => missedRules(team, books, data, settings, now), [team, books, data, settings, now]);

  useEffect(() => {
    if (!justChosen.current) return;
    boxRef.current?.querySelector(`[data-rm="stuck|${justChosen.current}"] button`)?.focus({ preventScroll: true });
    justChosen.current = null;
  }, [chosen]);

  const store = data?.store;
  if (!store || !Array.isArray(team)) return null;

  const teamById = new Map(team.map((person) => [person.id, person]));
  const wasSentHere = ({ rule, user }) => lastRuleMessage(outbox, rule, user, now)?.state === 'sent';
  const items = all.filter((item) => ruleTrouble(item.rule, status, now) === null && !wasSentHere(item));

  /** Whether this box should be showing the rule's messages now. */
  const isRunning = (rule) => {
    const due = ruleDue(rule, now, settings, store.trials?.find((row) => row.rule === rule)?.day);
    if (settings.rules[rule].mode === 'prepared') return due !== 'no';
    return PAGE_RULES.includes(rule) && due === 'due';
  };
  const unknown = ['seen', 'unexplained', 'behind', 'stuck'].filter((rule) => isRunning(rule) && ruleTrouble(rule, status, now));
  const wasTried = (rule) => outbox.results.some(({ body }) => body.rule?.name === rule && body.rule.day === cairoDay(now));
  const late = status.store.state === 'ok' ? missed.filter((rule) => !wasTried(rule)) : [];
  if (items.length + unknown.length + late.length === 0) return null;

  // The pressed button goes away with its row.
  const moveFocus = () => document.getElementById(items.length > 1 ? 'rdh' : 'app')?.focus({ preventScroll: true });

  return (
    <section className="pn" id="ready" aria-labelledby="rdh" ref={boxRef}>
      <div className="ph2">
        <h2 id="rdh" tabIndex={-1}>
          Ready to send
        </h2>
        <span className="mut">{items.length}</span>
      </div>
      <div className="rqs">
        {items.map((item) =>
          item.user === null ? (
            <ChooseWho
              key={item.books[0].task.id}
              item={item}
              teamById={teamById}
              onChoose={(book, user) => {
                justChosen.current = user;
                setChosen((before) => ({ ...before, [book]: user }));
              }}
            />
          ) : (
            <Message key={`${item.rule}|${item.user}`} item={item} person={teamById.get(item.user)} onSkipped={moveFocus} />
          ),
        )}
      </div>
      {unknown.map((rule) => (
        <p className="hint rln" key={rule}>
          {RULE_NAMES[rule]}: not known. {ruleTrouble(rule, status, now)}
        </p>
      ))}
      {late.map((rule) => (
        <p className="hint rln" key={rule}>
          {RULE_NAMES[rule]}: did not run at {clockFromMinutes(settings.rules[rule].at)}
        </p>
      ))}
    </section>
  );
}
