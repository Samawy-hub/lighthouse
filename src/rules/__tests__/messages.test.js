import { describe, it, expect } from 'vitest';
import { withDefaults } from '../settings.js';
import {
  DEFAULT_TEXTS,
  arabicCount,
  arabicDate,
  arabicRange,
  messageFor,
  seenVariant,
} from '../messages.js';

// Winter Cairo is UTC+2: 08:30Z = 10:30 Cairo, 10:30Z = 12:30 Cairo (Sunday 2026-12-20)
const MORNING = Date.parse('2026-12-20T08:30Z');
const AFTERNOON = Date.parse('2026-12-20T10:30Z');
const FORM_URL = 'https://forms.clickup.com/leave-form';

const base = withDefaults({ leave: { formUrl: FORM_URL } });
const noForm = withDefaults({ leave: { formUrl: '' } });

const female = { nameAr: 'نور', form: 'f' };
const male = { nameAr: 'عمر', form: 'm' };

describe('messages rules', () => {
  describe('DEFAULT_TEXTS shape', () => {
    it('exports all nine gendered keys plus reminder', () => {
      for (const key of [
        'seenA',
        'seenB',
        'unexplained',
        'behind',
        'stuck',
        'check',
        'sickLogged',
        'leaveLogged',
        'declined',
      ]) {
        expect(typeof DEFAULT_TEXTS[key].f).toBe('string');
        expect(typeof DEFAULT_TEXTS[key].m).toBe('string');
      }
      expect(typeof DEFAULT_TEXTS.reminder).toBe('string');
    });
  });

  describe('spec §6 exact texts in both forms', () => {
    it('seenA (f and m)', () => {
      expect(messageFor('seenA', female, {}, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'لسه ما ظهرتيش النهاردة، كله تمام؟\n' +
          'لو إجازة سجليها من هنا: https://forms.clickup.com/leave-form',
      });
      expect(messageFor('seenA', male, {}, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر\n' +
          'لسه ما ظهرتش النهاردة، كله تمام؟\n' +
          'لو إجازة سجلها من هنا: https://forms.clickup.com/leave-form',
      });
    });

    it('seenB (f and m)', () => {
      expect(messageFor('seenB', female, {}, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور، فينك النهاردة؟\n' +
          'لو فيه حاجة قوليلي، ولو إجازة سجليها من هنا: https://forms.clickup.com/leave-form',
      });
      expect(messageFor('seenB', male, {}, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر، فينك النهاردة؟\n' +
          'لو فيه حاجة قولّي، ولو إجازة سجلها من هنا: https://forms.clickup.com/leave-form',
      });
    });

    it('unexplained (f and m)', () => {
      // 2026-12-20 is Sunday (الأحد)
      expect(messageFor('unexplained', female, { day: '2026-12-20' }, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'يوم الأحد مالوش ساعات ولا إجازة عندي\n' +
          'كنتي إجازة ولا نسيتي التايمر؟\n' +
          'لو إجازة سجليها من هنا: https://forms.clickup.com/leave-form',
      });
      expect(messageFor('unexplained', male, { day: '2026-12-20' }, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر\n' +
          'يوم الأحد مالوش ساعات ولا إجازة عندي\n' +
          'كنت إجازة ولا نسيت التايمر؟\n' +
          'لو إجازة سجلها من هنا: https://forms.clickup.com/leave-form',
      });
    });

    it('behind (f and m)', () => {
      expect(messageFor('behind', female, { minutes: 240 }, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'ناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي\n' +
          'لو فيه حاجة معطلاكي قوليلي نحلها سوا',
      });
      expect(messageFor('behind', male, { minutes: 240 }, MORNING, base)).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر\n' +
          'ناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي\n' +
          'لو فيه حاجة معطلاك قولّي نحلها سوا',
      });
    });

    it('stuck (f and m) with flat values and single-item books array', () => {
      const expectedF =
        'صباح الفل يا نور\n' +
        'أخبار "قهوة الصباح" إيه؟ بقاله ٤ أيام في in progress\n' +
        'قوليلي وصلتي لفين، ولو مستنية حد عرفيني';
      const expectedM =
        'صباح الفل يا عمر\n' +
        'أخبار "قهوة الصباح" إيه؟ بقاله ٤ أيام في in progress\n' +
        'قولّي وصلت لفين، ولو مستني حد عرفني';

      expect(
        messageFor('stuck', female, { book: 'قهوة الصباح', days: 4, step: 'in progress' }, MORNING, base),
      ).toEqual({ complete: true, text: expectedF });
      expect(
        messageFor('stuck', male, { book: 'قهوة الصباح', days: 4, step: 'in progress' }, MORNING, base),
      ).toEqual({ complete: true, text: expectedM });

      expect(
        messageFor(
          'stuck',
          female,
          { books: [{ title: 'قهوة الصباح', why: 'step', days: 4, step: 'in progress' }] },
          MORNING,
          base,
        ),
      ).toEqual({ complete: true, text: expectedF });
      expect(
        messageFor(
          'stuck',
          male,
          { books: [{ title: 'قهوة الصباح', why: 'step', days: 4, step: 'in progress' }] },
          MORNING,
          base,
        ),
      ).toEqual({ complete: true, text: expectedM });
    });

    it('check (f and m)', () => {
      expect(messageFor('check', female, {}, AFTERNOON, base)).toEqual({
        complete: true,
        text:
          'مساء الفل يا نور\n' +
          'أخبارك إيه؟ الدنيا ماشية معاكي؟\n' +
          'لو محتاجة حاجة أنا موجود',
      });
      expect(messageFor('check', male, {}, AFTERNOON, base)).toEqual({
        complete: true,
        text:
          'مساء الفل يا عمر\n' +
          'أخبارك إيه؟ الدنيا ماشية معاك؟\n' +
          'لو محتاج حاجة أنا موجود',
      });
    });

    it('sickLogged (f and m) for today', () => {
      expect(
        messageFor('sickLogged', female, { from: '2026-12-20', to: '2026-12-20' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'ألف سلامة عليكي يا نور\nسجلتلك إجازة النهاردة، ارتاحي',
      });
      expect(
        messageFor('sickLogged', male, { from: '2026-12-20', to: '2026-12-20' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'ألف سلامة عليك يا عمر\nسجلتلك إجازة النهاردة، ارتاح',
      });
    });

    it('leaveLogged (f and m) for today', () => {
      expect(
        messageFor('leaveLogged', female, { from: '2026-12-20', to: '2026-12-20' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'تمام يا نور، سجلتلك إجازة النهاردة\nلو فيه حاجة غلط قوليلي',
      });
      expect(
        messageFor('leaveLogged', male, { from: '2026-12-20', to: '2026-12-20' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'تمام يا عمر، سجلتلك إجازة النهاردة\nلو فيه حاجة غلط قولّي',
      });
    });

    it('declined (f and m)', () => {
      const vals = {
        from: '2026-12-29',
        to: '2026-12-31',
        reason: 'فيه حد تاني إجازة في نفس الأيام',
      };
      expect(messageFor('declined', female, vals, MORNING, base)).toEqual({
        complete: true,
        text:
          'معلش يا نور، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر\n' +
          'فيه حد تاني إجازة في نفس الأيام\n' +
          'شوفي أيام تانية وابعتيهالي',
      });
      expect(messageFor('declined', male, vals, MORNING, base)).toEqual({
        complete: true,
        text:
          'معلش يا عمر، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر\n' +
          'فيه حد تاني إجازة في نفس الأيام\n' +
          'شوف أيام تانية وابعتهالي',
      });
    });

    it('reminder (both forms, using Correction 7 dual خدمتين)', () => {
      const expected = 'عندك ٣ طلبات إجازة مستنية رد\nوخدمتين جاهزة تتبعت للعميل';
      expect(messageFor('reminder', female, { requests: 3, services: 2 }, MORNING, base)).toEqual({
        complete: true,
        text: expected,
      });
      expect(messageFor('reminder', male, { requests: 3, services: 2 }, MORNING, base)).toEqual({
        complete: true,
        text: expected,
      });
      expect(messageFor('reminder', null, { requests: 3, services: 2 }, MORNING, base)).toEqual({
        complete: true,
        text: expected,
      });
    });
  });

  describe('arabicCount, arabicDate, arabicRange', () => {
    it('formats day, hour, request, and service counts with Arabic-Indic digits', () => {
      expect([1, 2, 3, 10, 11].map((n) => arabicCount(n, 'day'))).toEqual([
        'يوم',
        'يومين',
        '٣ أيام',
        '١٠ أيام',
        '١١ يوم',
      ]);
      expect([1, 2, 4, 11].map((n) => arabicCount(n, 'hour'))).toEqual([
        'ساعة',
        'ساعتين',
        '٤ ساعات',
        '١١ ساعة',
      ]);
      expect([1, 2, 3, 10, 11].map((n) => arabicCount(n, 'request'))).toEqual([
        'طلب إجازة',
        'طلبين إجازة',
        '٣ طلبات إجازة',
        '١٠ طلبات إجازة',
        '١١ طلب إجازة',
      ]);
      expect([1, 2, 3, 10, 11].map((n) => arabicCount(n, 'service'))).toEqual([
        'خدمة',
        'خدمتين',
        '٣ خدمات',
        '١٠ خدمات',
        '١١ خدمة',
      ]);
    });

    it('formats dates for all twelve months with Arabic-Indic digits', () => {
      expect(arabicDate('2026-01-01')).toBe('١ يناير');
      expect(arabicDate('2026-02-02')).toBe('٢ فبراير');
      expect(arabicDate('2026-03-03')).toBe('٣ مارس');
      expect(arabicDate('2026-04-04')).toBe('٤ أبريل');
      expect(arabicDate('2026-05-05')).toBe('٥ مايو');
      expect(arabicDate('2026-06-06')).toBe('٦ يونيو');
      expect(arabicDate('2026-07-07')).toBe('٧ يوليو');
      expect(arabicDate('2026-08-08')).toBe('٨ أغسطس');
      expect(arabicDate('2026-09-09')).toBe('٩ سبتمبر');
      expect(arabicDate('2026-10-10')).toBe('١٠ أكتوبر');
      expect(arabicDate('2026-11-11')).toBe('١١ نوفمبر');
      expect(arabicDate('2026-12-16')).toBe('١٦ ديسمبر');
    });

    it('formats date ranges within a month, across months/years, and for a single day', () => {
      expect(arabicRange('2026-12-29', '2026-12-31')).toBe('من ٢٩ لـ ٣١ ديسمبر');
      expect(arabicRange('2026-12-29', '2027-01-04')).toBe('من ٢٩ ديسمبر لـ ٤ يناير');
      expect(arabicRange('2026-12-29', '2026-12-29')).toBe('يوم ٢٩ ديسمبر');
    });
  });

  describe('plan test table edge cases', () => {
    it('11:59 Cairo gives صباح الفل and 12:00 Cairo gives مساء الفل (winter and summer DST)', () => {
      // Winter (UTC+2): 09:59Z = 11:59 Cairo, 10:00Z = 12:00 Cairo
      const winterBefore = Date.parse('2026-12-20T09:59Z');
      const winterAt = Date.parse('2026-12-20T10:00Z');
      expect(messageFor('check', female, {}, winterBefore, base).text.startsWith('صباح الفل')).toBe(true);
      expect(messageFor('check', female, {}, winterAt, base).text.startsWith('مساء الفل')).toBe(true);

      // Summer (UTC+3): 08:59Z = 11:59 Cairo, 09:00Z = 12:00 Cairo
      const summerBefore = Date.parse('2027-07-01T08:59Z');
      const summerAt = Date.parse('2027-07-01T09:00Z');
      expect(messageFor('check', male, {}, summerBefore, base).text.startsWith('صباح الفل')).toBe(true);
      expect(messageFor('check', male, {}, summerAt, base).text.startsWith('مساء الفل')).toBe(true);
    });

    it('4 h 50 behind rounds down to ٤ ساعات', () => {
      const res = messageFor('behind', female, { minutes: 290 }, MORNING, base);
      expect(res.text).toBe(
        'صباح الفل يا نور\n' +
          'ناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي\n' +
          'لو فيه حاجة معطلاكي قوليلي نحلها سوا',
      );
    });

    it('drops the form clause cleanly when form link is empty', () => {
      expect(messageFor('seenA', female, {}, MORNING, noForm)).toEqual({
        complete: true,
        text: 'صباح الفل يا نور\nلسه ما ظهرتيش النهاردة، كله تمام؟',
      });
      expect(messageFor('seenA', male, {}, MORNING, noForm)).toEqual({
        complete: true,
        text: 'صباح الفل يا عمر\nلسه ما ظهرتش النهاردة، كله تمام؟',
      });
      expect(messageFor('seenB', female, {}, MORNING, noForm)).toEqual({
        complete: true,
        text: 'صباح الفل يا نور، فينك النهاردة؟\nلو فيه حاجة قوليلي',
      });
      expect(messageFor('seenB', male, {}, MORNING, noForm)).toEqual({
        complete: true,
        text: 'صباح الفل يا عمر، فينك النهاردة؟\nلو فيه حاجة قولّي',
      });
      expect(messageFor('unexplained', female, { day: '2026-12-20' }, MORNING, noForm)).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'يوم الأحد مالوش ساعات ولا إجازة عندي\n' +
          'كنتي إجازة ولا نسيتي التايمر؟',
      });
      // values.form can also override settings formUrl to empty
      expect(messageFor('seenB', female, { form: '' }, MORNING, base).text).toBe(
        'صباح الفل يا نور، فينك النهاردة؟\nلو فيه حاجة قوليلي',
      );
    });

    it('sick leave logged for 12-29 to 12-31 uses arabicRange instead of النهاردة', () => {
      expect(
        messageFor('sickLogged', female, { from: '2026-12-29', to: '2026-12-31' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'ألف سلامة عليكي يا نور\nسجلتلك إجازة من ٢٩ لـ ٣١ ديسمبر، ارتاحي',
      });
      expect(
        messageFor('leaveLogged', male, { from: '2026-12-29', to: '2026-12-29' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'تمام يا عمر، سجلتلك إجازة يوم ٢٩ ديسمبر\nلو فيه حاجة غلط قولّي',
      });
    });

    it('returns complete: false with … for missing name and masculine fallback for missing form', () => {
      expect(messageFor('seenA', { nameAr: '', form: 'f' }, {}, MORNING, noForm)).toEqual({
        complete: false,
        text: 'صباح الفل يا …\nلسه ما ظهرتيش النهاردة، كله تمام؟',
      });
      expect(messageFor('seenA', { nameAr: 'نور', form: '' }, {}, MORNING, noForm)).toEqual({
        complete: false,
        text: 'صباح الفل يا نور\nلسه ما ظهرتش النهاردة، كله تمام؟',
      });
      expect(messageFor('seenA', { nameAr: '', form: '' }, {}, MORNING, noForm)).toEqual({
        complete: false,
        text: 'صباح الفل يا …\nلسه ما ظهرتش النهاردة، كله تمام؟',
      });
    });

    it('renders a book title containing {name} or $& literally in one pass', () => {
      const tricky = 'كتاب {name} و $& و $1 و $$';
      const single = messageFor(
        'stuck',
        female,
        { book: tricky, days: 3, step: 'qc' },
        MORNING,
        base,
      );
      expect(single.text).toBe(
        'صباح الفل يا نور\n' +
          'أخبار "كتاب {name} و $& و $1 و $$" إيه؟ بقاله ٣ أيام في qc\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      );
    });

    it('formats stuck by due date for today, yesterday, and an earlier date', () => {
      // now is 2026-12-20
      const dueToday = messageFor(
        'stuck',
        female,
        { books: [{ title: 'قهوة الصباح', why: 'due', due: '2026-12-20' }] },
        MORNING,
        base,
      );
      expect(dueToday.text).toBe(
        'صباح الفل يا نور\n' +
          'أخبار "قهوة الصباح" إيه؟ ميعاده النهاردة\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      );

      const dueYesterday = messageFor(
        'stuck',
        male,
        { books: [{ title: 'قهوة الصباح', why: 'due', due: '2026-12-19' }] },
        MORNING,
        base,
      );
      expect(dueYesterday.text).toBe(
        'صباح الفل يا عمر\n' +
          'أخبار "قهوة الصباح" إيه؟ ميعاده كان امبارح\n' +
          'قولّي وصلت لفين، ولو مستني حد عرفني',
      );

      const dueEarlier = messageFor(
        'stuck',
        female,
        { books: [{ title: 'قهوة الصباح', why: 'due', due: '2026-12-16' }] },
        MORNING,
        base,
      );
      expect(dueEarlier.text).toBe(
        'صباح الفل يا نور\n' +
          'أخبار "قهوة الصباح" إيه؟ ميعاده كان ١٦ ديسمبر\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      );
    });

    it('combines several stuck books of one person into one greeting, one line per book, one closing', () => {
      const books = [
        { title: 'قهوة الصباح', why: 'step', days: 4, step: 'in progress' },
        { title: 'مرفأ هادئ', why: 'due', due: '2026-12-20' },
        { title: 'أوراق {name} $&', why: 'due', due: '2026-12-16' },
      ];
      const resF = messageFor('stuck', female, { books }, MORNING, base);
      expect(resF).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          '- "قهوة الصباح": بقاله ٤ أيام في in progress\n' +
          '- "مرفأ هادئ": ميعاده النهاردة\n' +
          '- "أوراق {name} $&": ميعاده كان ١٦ ديسمبر\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      });

      const resM = messageFor('stuck', male, { books: books.slice(0, 2) }, MORNING, base);
      expect(resM).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر\n' +
          '- "قهوة الصباح": بقاله ٤ أيام في in progress\n' +
          '- "مرفأ هادئ": ميعاده النهاردة\n' +
          'قولّي وصلت لفين، ولو مستني حد عرفني',
      });
    });

    it('uses the lead custom text in Settings for that form only', () => {
      const custom = withDefaults({
        texts: {
          behind: {
            f: '{greeting} يا {name}، فاضلك {hours} الأسبوع ده',
            m: '',
          },
        },
      });
      expect(messageFor('behind', female, { minutes: 120 }, MORNING, custom)).toEqual({
        complete: true,
        text: 'صباح الفل يا نور، فاضلك ساعتين الأسبوع ده',
      });
      expect(messageFor('behind', male, { minutes: 120 }, MORNING, custom)).toEqual({
        complete: true,
        text:
          'صباح الفل يا عمر\n' +
          'ناقصك ساعتين في الأسبوع ده لحد دلوقتي\n' +
          'لو فيه حاجة معطلاك قولّي نحلها سوا',
      });
    });

    it('formats reminder with 0 requests, 0 services, both 0, and counts 1, 2, 3, 11', () => {
      expect(messageFor('reminder', null, { requests: 3, services: 0 }, MORNING, base)).toEqual({
        complete: true,
        text: 'عندك ٣ طلبات إجازة مستنية رد',
      });
      expect(messageFor('reminder', null, { requests: 0, services: 2 }, MORNING, base)).toEqual({
        complete: true,
        text: 'خدمتين جاهزة تتبعت للعميل',
      });
      expect(messageFor('reminder', null, { requests: 0, services: 0 }, MORNING, base)).toEqual({
        complete: true,
        text: '',
      });

      expect(messageFor('reminder', null, { requests: 1, services: 1 }, MORNING, base).text).toBe(
        'عندك طلب إجازة مستنية رد\nوخدمة جاهزة تتبعت للعميل',
      );
      expect(messageFor('reminder', null, { requests: 2, services: 2 }, MORNING, base).text).toBe(
        'عندك طلبين إجازة مستنية رد\nوخدمتين جاهزة تتبعت للعميل',
      );
      expect(messageFor('reminder', null, { requests: 3, services: 3 }, MORNING, base).text).toBe(
        'عندك ٣ طلبات إجازة مستنية رد\nو٣ خدمات جاهزة تتبعت للعميل',
      );
      expect(messageFor('reminder', null, { requests: 11, services: 11 }, MORNING, base).text).toBe(
        'عندك ١١ طلب إجازة مستنية رد\nو١١ خدمة جاهزة تتبعت للعميل',
      );
    });

    it('maps all seven weekdays in unexplained', () => {
      // 2026-12-20 is Sunday through 2026-12-26 Saturday
      const expected = [
        ['2026-12-20', 'الأحد'],
        ['2026-12-21', 'الاتنين'],
        ['2026-12-22', 'التلات'],
        ['2026-12-23', 'الأربع'],
        ['2026-12-24', 'الخميس'],
        ['2026-12-25', 'الجمعة'],
        ['2026-12-26', 'السبت'],
      ];
      for (const [day, name] of expected) {
        const res = messageFor('unexplained', male, { day }, MORNING, noForm);
        expect(res.text).toContain(`يوم ${name} مالوش ساعات ولا إجازة عندي`);
      }
    });

    it('seenVariant alternates seenA and seenB and defaults to seenA', () => {
      expect(seenVariant('seenA')).toBe('seenB');
      expect(seenVariant('seenB')).toBe('seenA');
      expect(seenVariant(null)).toBe('seenA');
      expect(seenVariant(undefined)).toBe('seenA');
      expect(seenVariant('')).toBe('seenA');
    });
  });

  describe('missing known placeholders and custom templates', () => {
    const customStuck = withDefaults({
      texts: {
        stuck: {
          f: '{greeting} يا {name}\n"{book}" واقف بقاله {days} في {step}',
        },
      },
    });

    it('replaces missing known placeholders with … and marks complete: false on custom due-stuck text', () => {
      const res = messageFor(
        'stuck',
        female,
        { books: [{ title: 'قهوة الصباح', why: 'due', due: '2026-12-20', days: null, step: '' }] },
        MORNING,
        customStuck,
      );
      expect(res).toEqual({
        complete: false,
        text: 'صباح الفل يا نور\n"قهوة الصباح" واقف بقاله … في …',
      });
    });

    it('fills {days} and {step} on custom due-stuck text when known', () => {
      const res = messageFor(
        'stuck',
        female,
        { books: [{ title: 'قهوة الصباح', why: 'due', due: '2026-12-20', days: 4, step: 'qc' }] },
        MORNING,
        customStuck,
      );
      expect(res).toEqual({
        complete: true,
        text: 'صباح الفل يا نور\n"قهوة الصباح" واقف بقاله ٤ أيام في qc',
      });
    });

    it('leaves an unknown {word} as typed without changing complete', () => {
      const s = withDefaults({
        texts: {
          check: {
            f: '{greeting} يا {name}\nرسالة فيها {word} عادي',
          },
        },
      });
      expect(messageFor('check', female, {}, MORNING, s)).toEqual({
        complete: true,
        text: 'صباح الفل يا نور\nرسالة فيها {word} عادي',
      });
    });

    it('keeps complete: true when a book is titled {days} in the default text', () => {
      expect(
        messageFor(
          'stuck',
          female,
          { books: [{ title: '{days}', why: 'due', due: '2026-12-20' }] },
          MORNING,
          base,
        ),
      ).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'أخبار "{days}" إيه؟ ميعاده النهاردة\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      });

      expect(
        messageFor('stuck', female, { book: '{days}', days: 4, step: 'qc' }, MORNING, base),
      ).toEqual({
        complete: true,
        text:
          'صباح الفل يا نور\n' +
          'أخبار "{days}" إيه؟ بقاله ٤ أيام في qc\n' +
          'قوليلي وصلتي لفين، ولو مستنية حد عرفيني',
      });
    });

    it('marks complete: false for any missing known placeholder across other keys while keeping empty form/reason complete', () => {
      const customCheck = withDefaults({
        texts: {
          check: { f: '{greeting} يا {name}\nيوم {day} و{hours}' },
          reminder: { m: 'عندك {requests} مستنية رد\n{book}' },
        },
      });
      expect(messageFor('check', female, {}, MORNING, customCheck)).toEqual({
        complete: false,
        text: 'صباح الفل يا نور\nيوم … و…',
      });
      expect(messageFor('reminder', null, { requests: 2, services: 0 }, MORNING, customCheck)).toEqual({
        complete: false,
        text: 'عندك طلبين إجازة مستنية رد\n…',
      });

      // Empty reason removes the line and stays complete: true
      expect(
        messageFor('declined', female, { from: '2026-12-29', to: '2026-12-31', reason: '' }, MORNING, base),
      ).toEqual({
        complete: true,
        text: 'معلش يا نور، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر\nشوفي أيام تانية وابعتيهالي',
      });
    });
  });
});
