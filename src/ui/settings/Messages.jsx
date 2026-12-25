import React from 'react';
import { DEFAULT_TEXTS, messageFor } from '../../rules/messages.js';
import { getTextFontStyle } from '../../utils/typography.js';
import { formatNames } from '../parts/format.js';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { Box, Reason, reasonOf, useTyped } from './fields.jsx';

const LEAVE = { from: '2026-12-29', to: '2026-12-31' };

// key, title, what its words mean, invented values for the preview
const TEXTS = [
  ['seenA', "When someone hasn't started", '{name} is the first name, {form} the leave form', {}],
  ['seenB', "When someone hasn't started, the next time", 'The two texts take turns', {}],
  ['unexplained', 'When a day has no hours and no leave', '{day} is the day of the week', { day: '2026-12-20' }],
  ['behind', 'When someone is behind', '{hours} is how far behind they are', { minutes: 240 }],
  [
    'stuck',
    'About a stuck book',
    '{book}, {step} and {days} come from the stuck list',
    { book: 'قهوة الصباح', days: 4, step: 'in progress' },
  ],
  ['check', 'Checking in', 'For everybody else', {}],
  ['sickLogged', 'After you log sick leave', '{when} is the days you logged', LEAVE],
  ['leaveLogged', 'After you log other leave', '{when} is the days you logged', LEAVE],
  [
    'declined',
    'Declining leave',
    '{dates} are the days asked for, {reason} says who is already off',
    { ...LEAVE, reason: 'منى إجازة في نفس الأيام' },
  ],
];

const SAMPLE = {
  f: { label: 'Feminine', person: { nameAr: 'نور', form: 'f' }, photo: { name: 'Nour' } },
  m: { label: 'Masculine', person: { nameAr: 'عمر', form: 'm' }, photo: { name: 'Omar' } },
};

function preview(s, key, form, text, values, now) {
  const own = { ...s, texts: { ...s.texts, [key]: { ...s.texts[key], [form]: text } } };
  return messageFor(key, SAMPLE[form].person, values, now, own);
}

/** The {words} of the text that this message has no value for. */
function missingWords(s, key, form, text, values, now) {
  const words = [...new Set(text.match(/\{[a-zA-Z]+\}/g) ?? [])];
  return words.filter((word) => !preview(s, key, form, word, values, now).complete);
}

function withText(s, key, form, text, original) {
  const own = { ...s.texts[key] };
  if (text === original) delete own[form];
  else own[form] = text;
  const texts = { ...s.texts, [key]: own };
  if (Object.keys(own).length === 0) delete texts[key];
  return { ...s, texts };
}

function MessageText({ s, now, change, textKey, form, title, values, label }) {
  const original = textKey === 'reminder' ? DEFAULT_TEXTS.reminder : DEFAULT_TEXTS[textKey][form];
  const saveText = (text) =>
    reasonOf(change((old) => withText(old, textKey, form, text.trim() || original, original)));
  const { field, reason, clear } = useTyped(s.texts[textKey]?.[form] ?? original, saveText);
  const text = field.value;
  const id = `${textKey}-${form}`;
  const { text: filled, complete } = preview(s, textKey, form, text, values, now);
  const missing = complete ? [] : missingWords(s, textKey, form, text, values, now);

  const bringBack = () => {
    clear();
    saveText(original);
    field.ref.current.focus(); // the button goes away
  };

  return (
    <div className="txf">
      <div className="rw2">
        <label htmlFor={`m-${id}`} className="sm mut">
          {label}
          <span className="vh">, {title}</span>
        </label>
        {text === original ? null : (
          <button
            type="button"
            className="lk sm"
            aria-label={`Bring back the original text, ${title}, ${label.toLowerCase()}`}
            onClick={bringBack}
          >
            Original text
          </button>
        )}
      </div>
      <textarea {...field} id={`m-${id}`} rows={4} dir="rtl" lang="ar" style={getTextFontStyle(text)} />
      <Reason>{reason}</Reason>
      <div className="pv">
        <Photo person={SAMPLE[form].photo} size={28} />
        <Text as="p" id={`v-${id}`} dir="rtl" text={filled} />
      </div>
      {missing.length ? <p className="sm warn">No value here for {formatNames(missing)}</p> : null}
    </div>
  );
}

export default function Messages({ s, now, change }) {
  const shared = { s, now, change };
  return (
    <Box title="Messages" id="b-msg">
      <p className="hint top">
        Lighthouse picks the text that fits. Everything goes to your private chat with that person in ClickUp.
      </p>
      {TEXTS.map(([key, title, note, values]) => (
        <div className="fr col tx" key={key}>
          <b>{title}</b>
          <span className="hint">{note}</span>
          <div className="tx2">
            {['f', 'm'].map((form) => (
              <MessageText key={form} {...shared} textKey={key} form={form} title={title} values={values} label={SAMPLE[form].label} />
            ))}
          </div>
        </div>
      ))}
      <div className="fr col tx">
        <b>Your own reminder</b>
        <span className="hint">
          This one comes to you. {'{requests}'} is leave waiting for an answer, {'{services}'} is work ready for a client
        </span>
        <MessageText {...shared} textKey="reminder" form="m" title="Your own reminder" values={{ requests: 3, services: 2 }} label="Text" />
      </div>
    </Box>
  );
}
