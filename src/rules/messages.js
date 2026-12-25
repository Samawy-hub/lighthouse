import { cairoDay, cairoMinutes, addDays, weekday } from './time.js';

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const WEEKDAYS = [
  'الأحد',
  'الاتنين',
  'التلات',
  'الأربع',
  'الخميس',
  'الجمعة',
  'السبت',
];

const MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

const NOUNS = {
  day: { one: 'يوم', two: 'يومين', many: 'أيام' },
  hour: { one: 'ساعة', two: 'ساعتين', many: 'ساعات' },
  request: { one: 'طلب إجازة', two: 'طلبين إجازة', many: 'طلبات إجازة' },
  service: { one: 'خدمة', two: 'خدمتين', many: 'خدمات' },
};

const NOON_MINUTES = 12 * 60;
const STUCK_DEFAULT_LINE = 'أخبار "{book}" إيه؟ بقاله {days} في {step}';

const KNOWN_PLACEHOLDERS = new Set([
  'greeting',
  'name',
  'day',
  'hours',
  'book',
  'days',
  'step',
  'dates',
  'reason',
  'form',
  'when',
  'requests',
  'services',
]);

export const DEFAULT_TEXTS = Object.freeze({
  seenA: Object.freeze({
    f: '{greeting} يا {name}\nلسه ما ظهرتيش النهاردة، كله تمام؟\nلو إجازة سجليها من هنا: {form}',
    m: '{greeting} يا {name}\nلسه ما ظهرتش النهاردة، كله تمام؟\nلو إجازة سجلها من هنا: {form}',
  }),
  seenB: Object.freeze({
    f: '{greeting} يا {name}، فينك النهاردة؟\nلو فيه حاجة قوليلي، ولو إجازة سجليها من هنا: {form}',
    m: '{greeting} يا {name}، فينك النهاردة؟\nلو فيه حاجة قولّي، ولو إجازة سجلها من هنا: {form}',
  }),
  unexplained: Object.freeze({
    f: '{greeting} يا {name}\nيوم {day} مالوش ساعات ولا إجازة عندي\nكنتي إجازة ولا نسيتي التايمر؟\nلو إجازة سجليها من هنا: {form}',
    m: '{greeting} يا {name}\nيوم {day} مالوش ساعات ولا إجازة عندي\nكنت إجازة ولا نسيت التايمر؟\nلو إجازة سجلها من هنا: {form}',
  }),
  behind: Object.freeze({
    f: '{greeting} يا {name}\nناقصك {hours} في الأسبوع ده لحد دلوقتي\nلو فيه حاجة معطلاكي قوليلي نحلها سوا',
    m: '{greeting} يا {name}\nناقصك {hours} في الأسبوع ده لحد دلوقتي\nلو فيه حاجة معطلاك قولّي نحلها سوا',
  }),
  stuck: Object.freeze({
    f: '{greeting} يا {name}\nأخبار "{book}" إيه؟ بقاله {days} في {step}\nقوليلي وصلتي لفين، ولو مستنية حد عرفيني',
    m: '{greeting} يا {name}\nأخبار "{book}" إيه؟ بقاله {days} في {step}\nقولّي وصلت لفين، ولو مستني حد عرفني',
  }),
  check: Object.freeze({
    f: '{greeting} يا {name}\nأخبارك إيه؟ الدنيا ماشية معاكي؟\nلو محتاجة حاجة أنا موجود',
    m: '{greeting} يا {name}\nأخبارك إيه؟ الدنيا ماشية معاك؟\nلو محتاج حاجة أنا موجود',
  }),
  sickLogged: Object.freeze({
    f: 'ألف سلامة عليكي يا {name}\nسجلتلك إجازة {when}، ارتاحي',
    m: 'ألف سلامة عليك يا {name}\nسجلتلك إجازة {when}، ارتاح',
  }),
  leaveLogged: Object.freeze({
    f: 'تمام يا {name}، سجلتلك إجازة {when}\nلو فيه حاجة غلط قوليلي',
    m: 'تمام يا {name}، سجلتلك إجازة {when}\nلو فيه حاجة غلط قولّي',
  }),
  declined: Object.freeze({
    f: 'معلش يا {name}، مش هينفع الإجازة {dates}\n{reason}\nشوفي أيام تانية وابعتيهالي',
    m: 'معلش يا {name}، مش هينفع الإجازة {dates}\n{reason}\nشوف أيام تانية وابعتهالي',
  }),
  reminder: 'عندك {requests} مستنية رد\nو{services} جاهزة تتبعت للعميل',
});

function toArabicDigits(n) {
  return String(n).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);
}

function parseDay(day) {
  return day.split('-').map(Number);
}

export function arabicCount(n, noun) {
  const forms = NOUNS[noun];
  if (!forms) throw new RangeError(`Unknown noun: ${noun}`);
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  if (n >= 3 && n <= 10) return `${toArabicDigits(n)} ${forms.many}`;
  return `${toArabicDigits(n)} ${forms.one}`;
}

export function arabicDate(day) {
  const [, m, d] = parseDay(day);
  return `${toArabicDigits(d)} ${MONTHS[m - 1]}`;
}

export function arabicRange(from, to) {
  if (!to || from === to) return `يوم ${arabicDate(from)}`;
  const [fy, fm, fd] = parseDay(from);
  const [ty, tm, td] = parseDay(to);
  if (fy === ty && fm === tm) {
    return `من ${toArabicDigits(fd)} لـ ${toArabicDigits(td)} ${MONTHS[fm - 1]}`;
  }
  return `من ${arabicDate(from)} لـ ${arabicDate(to)}`;
}

// Single-pass replacement on the template: values containing "{name}" or "$&" are never re-expanded,
// known placeholders without a value become "…" and flag missing, unknown {words} stay as typed.
function renderTemplate(template, vars) {
  let missing = false;
  const text = template.replace(/\{([a-zA-Z]+)\}/g, (match, token) => {
    if (Object.prototype.hasOwnProperty.call(vars, token)) return vars[token];
    if (KNOWN_PLACEHOLDERS.has(token)) {
      missing = true;
      return '…';
    }
    return match;
  });
  return { text, missing };
}

function stripEmptyForm(template) {
  let out = template;
  for (;;) {
    const idx = out.indexOf('{form}');
    if (idx === -1) return out;
    const nlAfter = out.indexOf('\n', idx);
    const lineEnd = nlAfter === -1 ? out.length : nlAfter;
    const cutStart = Math.max(out.lastIndexOf('\n', idx - 1), out.lastIndexOf('،', idx - 1));
    if (cutStart >= 0) {
      out = out.slice(0, cutStart) + out.slice(lineEnd);
    } else {
      out = nlAfter === -1 ? '' : out.slice(nlAfter + 1);
    }
  }
}

function stripEmptyReason(template) {
  return template
    .split('\n')
    .filter((line) => line.trim() !== '{reason}')
    .join('\n');
}

function pickTemplate(key, form, s) {
  const custom = s?.texts?.[key]?.[form];
  if (typeof custom === 'string' && custom.trim().length > 0) return custom;
  const def = DEFAULT_TEXTS[key];
  return typeof def === 'string' ? def : def[form];
}

function duePhrase(due, today) {
  if (due === today) return 'ميعاده النهاردة';
  if (due === addDays(today, -1)) return 'ميعاده كان امبارح';
  return `ميعاده كان ${arabicDate(due)}`;
}

function stuckItemPhrase(item, today) {
  if (item.why === 'due') {
    if (typeof item.due === 'string' && item.due.trim().length > 0) {
      return { text: duePhrase(item.due, today), missing: false };
    }
    return { text: '…', missing: true };
  }
  const hasDays = typeof item.days === 'number' && Number.isFinite(item.days);
  const hasStep = item.step != null && String(item.step).trim().length > 0;
  const daysText = hasDays ? arabicCount(item.days, 'day') : '…';
  const stepText = hasStep ? String(item.step) : '…';
  return { text: `بقاله ${daysText} في ${stepText}`, missing: !hasDays || !hasStep };
}

function renderStuck(template, books, vars, today) {
  if (books.length === 0) return { text: '', missing: false };
  if (books.length === 1) {
    const item = books[0];
    const itemVars = { ...vars };
    delete itemVars.book;
    delete itemVars.days;
    delete itemVars.step;
    if (typeof item.title === 'string' && item.title.trim().length > 0) {
      itemVars.book = item.title;
    }
    if (typeof item.days === 'number' && Number.isFinite(item.days)) {
      itemVars.days = arabicCount(item.days, 'day');
    }
    if (item.step != null && String(item.step).trim().length > 0) {
      itemVars.step = String(item.step);
    }

    if (item.why === 'due' && template.includes(STUCK_DEFAULT_LINE)) {
      const tpl = template.replace(STUCK_DEFAULT_LINE, 'أخبار "{book}" إيه؟ {duePhrase}');
      if (typeof item.due === 'string' && item.due.trim().length > 0) {
        itemVars.duePhrase = duePhrase(item.due, today);
        return renderTemplate(tpl, itemVars);
      }
      const res = renderTemplate(tpl, { ...itemVars, duePhrase: '…' });
      return { text: res.text, missing: true };
    }
    return renderTemplate(template, itemVars);
  }

  const lines = template.split('\n');
  const greetingRes = renderTemplate(lines[0], vars);
  let missing = greetingRes.missing;
  const bookLines = books.map((item) => {
    const title = typeof item.title === 'string' && item.title.trim().length > 0 ? item.title : null;
    if (!title) missing = true;
    const phraseRes = stuckItemPhrase(item, today);
    if (phraseRes.missing) missing = true;
    return `- "${title ?? '…'}": ${phraseRes.text}`;
  });
  const closingRaw = lines.length >= 3 ? lines.slice(2).join('\n') : lines[1] || '';
  let closing = '';
  if (closingRaw) {
    const closingRes = renderTemplate(closingRaw, vars);
    if (closingRes.missing) missing = true;
    closing = closingRes.text;
  }
  return {
    text: [greetingRes.text, ...bookLines, ...(closing ? [closing] : [])].join('\n'),
    missing,
  };
}

function renderReminder(template, values, greeting) {
  const requests = Number(values.requests) || 0;
  const services = Number(values.services) || 0;
  if (requests <= 0 && services <= 0) return { text: '', missing: false };

  const lines = template.split('\n').filter((line) => {
    if (line.includes('{requests}') && requests <= 0) return false;
    if (line.includes('{services}') && services <= 0) return false;
    return true;
  });

  const normalized =
    requests <= 0 && services > 0
      ? lines.map((line) => line.replace(/^و(?=\{services\})/, ''))
      : lines;

  const vars = {};
  if (greeting) vars.greeting = greeting;
  if (requests > 0) vars.requests = arabicCount(requests, 'request');
  if (services > 0) vars.services = arabicCount(services, 'service');
  return renderTemplate(normalized.join('\n'), vars);
}

/**
 * Build a ready-to-send Egyptian Arabic message for a template key.
 *
 * `values` holds raw fields; each message uses only what it needs:
 * - day:      Day ('YYYY-MM-DD') for `unexplained` (formatted as Arabic weekday)
 * - minutes:  whole minutes behind for `behind` (rounded down to whole hours)
 * - book:     single book title for `stuck` (when `books` is not passed)
 * - since:    optional timestamp when a book entered its step (unused by defaults)
 * - due:      Day ('YYYY-MM-DD') due date for `stuck` (when `books` is not passed)
 * - step:     status or Current Action name for `stuck` (when `books` is not passed)
 * - days:     working days spent in step for `stuck` (when `books` is not passed)
 * - books:    list of `{ title, why: 'due'|'step', days, step, due }` for `stuck`
 * - from, to: Day range for `sickLogged`, `leaveLogged` (`{when}`), and `declined` (`{dates}`)
 * - reason:   decline reason line for `declined`
 * - form:     leave form URL override for `seenA`, `seenB`, `unexplained` (defaults to `s.leave.formUrl`)
 * - requests: waiting leave request count for `reminder`
 * - services: ready-to-send service count for `reminder`
 */
export function messageFor(key, person, values, now, s) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_TEXTS, key)) {
    throw new RangeError(`Unknown message key: ${key}`);
  }

  const vals = values || {};
  const hasForm = person?.form === 'f' || person?.form === 'm';
  const form = hasForm ? person.form : 'm';
  const greeting = Number.isFinite(now)
    ? cairoMinutes(now) < NOON_MINUTES
      ? 'صباح الفل'
      : 'مساء الفل'
    : undefined;

  if (key === 'reminder') {
    const template = pickTemplate(key, form, s);
    const res = renderReminder(template, vals, greeting);
    return { text: res.text, complete: !res.missing };
  }

  const rawName = typeof person?.nameAr === 'string' ? person.nameAr.trim() : '';
  const hasName = rawName.length > 0;
  const today = cairoDay(now);

  const vars = {};
  if (greeting) vars.greeting = greeting;
  if (hasName) vars.name = rawName;
  if (typeof vals.day === 'string' && vals.day.trim().length > 0) {
    vars.day = WEEKDAYS[weekday(vals.day)];
  }
  if (typeof vals.minutes === 'number' && Number.isFinite(vals.minutes)) {
    vars.hours = arabicCount(Math.floor(vals.minutes / 60), 'hour');
  }
  if (typeof vals.book === 'string' && vals.book.trim().length > 0) {
    vars.book = vals.book;
  }
  if (typeof vals.days === 'number' && Number.isFinite(vals.days)) {
    vars.days = arabicCount(vals.days, 'day');
  }
  if (vals.step != null && String(vals.step).trim().length > 0) {
    vars.step = String(vals.step);
  }
  if (typeof vals.from === 'string' && vals.from.trim().length > 0) {
    vars.dates = arabicRange(vals.from, vals.to);
  }
  if (typeof vals.requests === 'number' && vals.requests > 0) {
    vars.requests = arabicCount(vals.requests, 'request');
  }
  if (typeof vals.services === 'number' && vals.services > 0) {
    vars.services = arabicCount(vals.services, 'service');
  }

  const leaveFrom = vals.from || vals.day;
  const leaveTo = vals.to || leaveFrom;
  if (leaveFrom) {
    vars.when = leaveFrom === today && leaveTo === today ? 'النهاردة' : arabicRange(leaveFrom, leaveTo);
  } else if (key === 'sickLogged' || key === 'leaveLogged') {
    vars.when = 'النهاردة';
  }

  let template = pickTemplate(key, form, s);

  const rawForm = vals.form !== undefined ? vals.form : s?.leave?.formUrl;
  const formUrl = typeof rawForm === 'string' ? rawForm.trim() : '';
  if (formUrl) {
    vars.form = formUrl;
  } else if (template.includes('{form}')) {
    template = stripEmptyForm(template);
  }

  const reason = typeof vals.reason === 'string' ? vals.reason.trim() : '';
  if (reason) {
    vars.reason = vals.reason;
  } else if (template.includes('{reason}')) {
    template = stripEmptyReason(template);
    vars.reason = '';
  }

  if (key === 'stuck') {
    const books = Array.isArray(vals.books)
      ? vals.books
      : [
          {
            title: vals.book,
            why: vals.why || (vals.due && vals.days == null && !vals.step ? 'due' : 'step'),
            days: vals.days,
            step: vals.step,
            due: vals.due,
          },
        ];
    const res = renderStuck(template, books, vars, today);
    return { text: res.text, complete: hasName && hasForm && !res.missing };
  }

  const res = renderTemplate(template, vars);
  return { text: res.text, complete: hasName && hasForm && !res.missing };
}

export function seenVariant(lastKey) {
  return lastKey === 'seenA' ? 'seenB' : 'seenA';
}
