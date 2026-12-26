const FORM_URL_PREFIX = 'https://forms.clickup.com/';
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_FORMS = new Set(['', 'f', 'm']);
const VALID_MODES = new Set(['auto', 'prepared']);
const MODE_RULES = ['seen', 'unexplained', 'behind', 'stuck'];
const ALL_RULES = ['seen', 'unexplained', 'behind', 'stuck', 'reminder'];

const DEFAULT_PERSON = Object.freeze({
  show: false,
  nameAr: '',
  form: '',
  annual: 30,
  home: 2,
});

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const DEFAULT_SETTINGS = deepFreeze({
  hours: { weekly: 30, workDays: [0, 1, 2, 3, 4], from: 480, to: 1080 },
  ramadan: { on: false, from: '', to: '', weekly: 25 },
  live: { breakAfter: 5, finishedAfter: 60 },
  limits: {
    digitization: { 'in progress': 3, qc: 2, help: 1 },
    audiobooks: { 'in progress': 2, 'pending review': 2, qc: 2 },
    services: {
      'Working on it': 3,
      'Ready for Review': 2,
      'Ready for Client': 1,
      'Client Feedback Received': 1,
      'Awaiting Client': 7,
      'Revisions Required': 1,
      'Applying Revisions': 1,
      'Applying Client Feedback': 1,
      Approved: 1,
      'Ready To Package': 1,
    },
  },
  holidays: [],
  leave: { carryMax: 10, formUrl: '' },
  people: {},
  hiddenLists: [],
  texts: {},
  rules: {
    on: false,
    seen: { on: false, at: 630, mode: 'auto' },
    unexplained: { on: false, at: 660, mode: 'auto' },
    behind: { on: false, at: 660, mode: 'prepared', weekday: 3, over: 180 },
    stuck: { on: false, at: 660, mode: 'prepared' },
    reminder: { on: false, at: 720 },
  },
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isIntInRange(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

function isValidDay(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function pickBool(v, fallback) {
  return typeof v === 'boolean' ? v : fallback;
}

function pickStr(v, fallback) {
  return typeof v === 'string' ? v : fallback;
}

function pickNum(v, fallback) {
  return isFiniteNumber(v) ? v : fallback;
}

function mergePerson(raw) {
  return {
    show: pickBool(raw.show, DEFAULT_PERSON.show),
    nameAr: pickStr(raw.nameAr, DEFAULT_PERSON.nameAr),
    form: VALID_FORMS.has(raw.form) ? raw.form : DEFAULT_PERSON.form,
    annual: pickNum(raw.annual, DEFAULT_PERSON.annual),
    home: pickNum(raw.home, DEFAULT_PERSON.home),
  };
}

export function withDefaults(saved) {
  const src = isPlainObject(saved) ? saved : {};
  const d = DEFAULT_SETTINGS;

  const h = isPlainObject(src.hours) ? src.hours : {};
  const workDays =
    Array.isArray(h.workDays) &&
    h.workDays.length > 0 &&
    h.workDays.every((day) => isIntInRange(day, 0, 6)) &&
    new Set(h.workDays).size === h.workDays.length
      ? [...h.workDays]
      : [...d.hours.workDays];

  const ram = isPlainObject(src.ramadan) ? src.ramadan : {};
  const live = isPlainObject(src.live) ? src.live : {};
  const leave = isPlainObject(src.leave) ? src.leave : {};

  const limits = {
    digitization: { ...d.limits.digitization },
    audiobooks: { ...d.limits.audiobooks },
    services: { ...d.limits.services },
  };
  if (isPlainObject(src.limits)) {
    for (const [group, map] of Object.entries(src.limits)) {
      if (UNSAFE_KEYS.has(group) || !isPlainObject(map)) continue;
      if (!Object.prototype.hasOwnProperty.call(limits, group)) limits[group] = {};
      for (const [step, val] of Object.entries(map)) {
        if (UNSAFE_KEYS.has(step) || !isFiniteNumber(val)) continue;
        limits[group][step] = val;
      }
    }
  }

  const holidays = Array.isArray(src.holidays)
    ? src.holidays
        .filter((item) => isPlainObject(item) && typeof item.day === 'string' && typeof item.name === 'string')
        .map((item) => ({ day: item.day, name: item.name }))
    : [];

  const people = {};
  if (isPlainObject(src.people)) {
    for (const [id, person] of Object.entries(src.people)) {
      if (UNSAFE_KEYS.has(id) || !isPlainObject(person)) continue;
      people[id] = mergePerson(person);
    }
  }

  const hiddenLists = Array.isArray(src.hiddenLists)
    ? src.hiddenLists.filter((item) => typeof item === 'string')
    : [];

  const texts = {};
  if (isPlainObject(src.texts)) {
    for (const [key, entry] of Object.entries(src.texts)) {
      if (UNSAFE_KEYS.has(key) || !isPlainObject(entry)) continue;
      const clean = {};
      if (typeof entry.f === 'string') clean.f = entry.f;
      if (typeof entry.m === 'string') clean.m = entry.m;
      texts[key] = clean;
    }
  }

  const r = isPlainObject(src.rules) ? src.rules : {};
  const pickRule = (name) => {
    const raw = isPlainObject(r[name]) ? r[name] : {};
    const def = d.rules[name];
    const out = {
      on: pickBool(raw.on, def.on),
      at: pickNum(raw.at, def.at),
    };
    if (name !== 'reminder') {
      out.mode = VALID_MODES.has(raw.mode) ? raw.mode : def.mode;
    }
    if (name === 'behind') {
      out.weekday = pickNum(raw.weekday, def.weekday);
      out.over = pickNum(raw.over, def.over);
    }
    return out;
  };

  return {
    hours: {
      weekly: pickNum(h.weekly, d.hours.weekly),
      workDays,
      from: pickNum(h.from, d.hours.from),
      to: pickNum(h.to, d.hours.to),
    },
    ramadan: {
      on: pickBool(ram.on, d.ramadan.on),
      from: pickStr(ram.from, d.ramadan.from),
      to: pickStr(ram.to, d.ramadan.to),
      weekly: pickNum(ram.weekly, d.ramadan.weekly),
    },
    live: {
      breakAfter: pickNum(live.breakAfter, d.live.breakAfter),
      finishedAfter: pickNum(live.finishedAfter, d.live.finishedAfter),
    },
    limits,
    holidays,
    leave: {
      carryMax: pickNum(leave.carryMax, d.leave.carryMax),
      formUrl: pickStr(leave.formUrl, d.leave.formUrl),
    },
    people,
    hiddenLists,
    texts,
    rules: {
      on: pickBool(r.on, d.rules.on),
      seen: pickRule('seen'),
      unexplained: pickRule('unexplained'),
      behind: pickRule('behind'),
      stuck: pickRule('stuck'),
      reminder: pickRule('reminder'),
    },
  };
}

export function validateSettings(input) {
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '', reason: 'settings must be an object' }] };
  }

  const errors = [];
  const err = (path, reason) => errors.push({ path, reason });
  const d = DEFAULT_SETTINGS;

  // hours
  if (input.hours !== undefined && !isPlainObject(input.hours)) {
    err('hours', 'must be an object');
  } else {
    const h = input.hours || {};
    const weekly = h.weekly !== undefined ? h.weekly : d.hours.weekly;
    if (!isFiniteNumber(weekly) || weekly <= 0 || weekly > 168) {
      err('hours.weekly', 'must be a number between 1 and 168');
    }
    const workDays = h.workDays !== undefined ? h.workDays : d.hours.workDays;
    if (
      !Array.isArray(workDays) ||
      workDays.length === 0 ||
      !workDays.every((day) => isIntInRange(day, 0, 6)) ||
      new Set(workDays).size !== workDays.length
    ) {
      err('hours.workDays', 'must be a non-empty list of distinct weekdays (0-6)');
    }
    const from = h.from !== undefined ? h.from : d.hours.from;
    const to = h.to !== undefined ? h.to : d.hours.to;
    const fromOk = isIntInRange(from, 0, 1439);
    const toOk = isIntInRange(to, 1, 1440);
    if (!fromOk) err('hours.from', 'must be an integer minute between 0 and 1439');
    if (!toOk) err('hours.to', 'must be an integer minute between 1 and 1440');
    else if (fromOk && to <= from) err('hours.to', 'must be after hours.from');
  }

  // ramadan
  if (input.ramadan !== undefined && !isPlainObject(input.ramadan)) {
    err('ramadan', 'must be an object');
  } else {
    const ram = input.ramadan || {};
    const on = ram.on !== undefined ? ram.on : d.ramadan.on;
    if (typeof on !== 'boolean') err('ramadan.on', 'must be a boolean');
    const weekly = ram.weekly !== undefined ? ram.weekly : d.ramadan.weekly;
    if (!isFiniteNumber(weekly) || weekly <= 0 || weekly > 168) {
      err('ramadan.weekly', 'must be a number between 1 and 168');
    }
    const from = ram.from !== undefined ? ram.from : d.ramadan.from;
    const to = ram.to !== undefined ? ram.to : d.ramadan.to;
    const fromValid = isValidDay(from);
    const toValid = isValidDay(to);
    if (on === true) {
      if (!fromValid) err('ramadan.from', 'must be a valid YYYY-MM-DD day when Ramadan is on');
      if (!toValid) err('ramadan.to', 'must be a valid YYYY-MM-DD day when Ramadan is on');
      else if (fromValid && to < from) err('ramadan.to', 'must be on or after ramadan.from');
    } else {
      if (from !== '' && !fromValid) err('ramadan.from', 'must be empty or a valid YYYY-MM-DD day');
      if (to !== '' && !toValid) err('ramadan.to', 'must be empty or a valid YYYY-MM-DD day');
      else if (fromValid && toValid && to < from) err('ramadan.to', 'must be on or after ramadan.from');
    }
  }

  // live
  if (input.live !== undefined && !isPlainObject(input.live)) {
    err('live', 'must be an object');
  } else {
    const live = input.live || {};
    const breakAfter = live.breakAfter !== undefined ? live.breakAfter : d.live.breakAfter;
    const finishedAfter = live.finishedAfter !== undefined ? live.finishedAfter : d.live.finishedAfter;
    const breakOk = isIntInRange(breakAfter, 0, 1439);
    const finishedOk = isIntInRange(finishedAfter, 1, 1440);
    if (!breakOk) err('live.breakAfter', 'must be an integer between 0 and 1439');
    if (!finishedOk) err('live.finishedAfter', 'must be an integer between 1 and 1440');
    else if (breakOk && finishedAfter <= breakAfter) {
      err('live.finishedAfter', 'must be greater than live.breakAfter');
    }
  }

  // limits
  if (input.limits !== undefined) {
    if (!isPlainObject(input.limits)) {
      err('limits', 'must be an object');
    } else {
      for (const [group, map] of Object.entries(input.limits)) {
        if (UNSAFE_KEYS.has(group)) continue;
        if (!isPlainObject(map)) {
          err(`limits.${group}`, 'must be an object');
          continue;
        }
        for (const [step, val] of Object.entries(map)) {
          if (UNSAFE_KEYS.has(step)) continue;
          if (!isIntInRange(val, 1, 365)) {
            err(`limits.${group}.${step}`, 'must be an integer between 1 and 365');
          }
        }
      }
    }
  }

  // holidays
  if (input.holidays !== undefined) {
    if (!Array.isArray(input.holidays)) {
      err('holidays', 'must be an array');
    } else {
      input.holidays.forEach((item, i) => {
        if (!isPlainObject(item)) {
          err(`holidays.${i}`, 'must be an object');
          return;
        }
        if (!isValidDay(item.day)) err(`holidays.${i}.day`, 'must be a valid YYYY-MM-DD day');
        if (typeof item.name !== 'string' || item.name.trim().length === 0 || item.name.length > 200) {
          err(`holidays.${i}.name`, 'must be a non-empty string up to 200 characters');
        }
      });
    }
  }

  // leave
  if (input.leave !== undefined && !isPlainObject(input.leave)) {
    err('leave', 'must be an object');
  } else {
    const leave = input.leave || {};
    const carryMax = leave.carryMax !== undefined ? leave.carryMax : d.leave.carryMax;
    if (!isIntInRange(carryMax, 0, 365)) err('leave.carryMax', 'must be an integer between 0 and 365');
    const formUrl = leave.formUrl !== undefined ? leave.formUrl : d.leave.formUrl;
    if (
      typeof formUrl !== 'string' ||
      (formUrl !== '' && (!formUrl.startsWith(FORM_URL_PREFIX) || formUrl.length > 500 || /\s/.test(formUrl)))
    ) {
      err('leave.formUrl', `must be empty or start with ${FORM_URL_PREFIX}`);
    }
  }

  // people
  if (input.people !== undefined) {
    if (!isPlainObject(input.people)) {
      err('people', 'must be an object');
    } else {
      for (const [id, person] of Object.entries(input.people)) {
        if (UNSAFE_KEYS.has(id)) continue;
        if (!isPlainObject(person)) {
          err(`people.${id}`, 'must be an object');
          continue;
        }
        if (person.show !== undefined && typeof person.show !== 'boolean') {
          err(`people.${id}.show`, 'must be a boolean');
        }
        if (person.nameAr !== undefined && (typeof person.nameAr !== 'string' || person.nameAr.length > 100)) {
          err(`people.${id}.nameAr`, 'must be a string up to 100 characters');
        }
        if (person.form !== undefined && !VALID_FORMS.has(person.form)) {
          err(`people.${id}.form`, "must be '', 'f', or 'm'");
        }
        if (person.annual !== undefined && !isIntInRange(person.annual, 0, 365)) {
          err(`people.${id}.annual`, 'must be an integer between 0 and 365');
        }
        // No longer a setting: old saves and old pages still have it. Checked here, dropped by withDefaults.
        if (person.sick !== undefined && !isIntInRange(person.sick, 0, 365)) {
          err(`people.${id}.sick`, 'must be an integer between 0 and 365');
        }
        if (person.home !== undefined && !isIntInRange(person.home, 0, 31)) {
          err(`people.${id}.home`, 'must be an integer between 0 and 31');
        }
      }
    }
  }

  // hiddenLists
  if (input.hiddenLists !== undefined) {
    if (!Array.isArray(input.hiddenLists)) {
      err('hiddenLists', 'must be an array');
    } else {
      input.hiddenLists.forEach((item, i) => {
        if (typeof item !== 'string' || item.trim().length === 0) {
          err(`hiddenLists.${i}`, 'must be a non-empty string');
        }
      });
    }
  }

  // texts
  if (input.texts !== undefined) {
    if (!isPlainObject(input.texts)) {
      err('texts', 'must be an object');
    } else {
      for (const [key, entry] of Object.entries(input.texts)) {
        if (UNSAFE_KEYS.has(key)) continue;
        if (!isPlainObject(entry)) {
          err(`texts.${key}`, 'must be an object');
          continue;
        }
        if (entry.f !== undefined && (typeof entry.f !== 'string' || entry.f.length > 2000)) {
          err(`texts.${key}.f`, 'must be a string of at most 2000 characters');
        }
        if (entry.m !== undefined && (typeof entry.m !== 'string' || entry.m.length > 2000)) {
          err(`texts.${key}.m`, 'must be a string of at most 2000 characters');
        }
      }
    }
  }

  // rules
  if (input.rules !== undefined) {
    if (!isPlainObject(input.rules)) {
      err('rules', 'must be an object');
    } else {
      const r = input.rules;
      if (r.on !== undefined && typeof r.on !== 'boolean') {
        err('rules.on', 'must be a boolean');
      }
      for (const name of ALL_RULES) {
        if (r[name] === undefined) continue;
        const rule = r[name];
        if (!isPlainObject(rule)) {
          err(`rules.${name}`, 'must be an object');
          continue;
        }
        if (rule.on !== undefined && typeof rule.on !== 'boolean') {
          err(`rules.${name}.on`, 'must be a boolean');
        }
        if (rule.at !== undefined && !isIntInRange(rule.at, 600, 900)) {
          err(`rules.${name}.at`, 'must be an integer minute between 600 (10:00) and 900 (15:00)');
        }
        if (MODE_RULES.includes(name) && rule.mode !== undefined && !VALID_MODES.has(rule.mode)) {
          err(`rules.${name}.mode`, "must be 'auto' or 'prepared'");
        }
        if (name === 'behind') {
          if (rule.weekday !== undefined && !isIntInRange(rule.weekday, 0, 6)) {
            err('rules.behind.weekday', 'must be an integer weekday between 0 and 6');
          }
          if (rule.over !== undefined && !isIntInRange(rule.over, 60, 10080)) {
            err('rules.behind.over', 'must be an integer between 60 and 10080 minutes');
          }
        }
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: withDefaults(input) };
}
