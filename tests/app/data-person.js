// Invented workspace fixtures specifically for Person panel e2e tests.
// Never modifies tests/app/fake-api.js.

export const EMPTY_PERSON = Object.freeze({
  id: '109',
  name: 'Rami Haddad',
  first: 'Rami',
  photo: null,
});

export const HIDDEN_PERSON = Object.freeze({
  id: '110',
  name: 'Karam Nassar',
  first: 'Karam',
  photo: null,
});

/**
 * Adds Arabic message metadata for several members, an empty shown member (no entries,
 * no books, no services, no leave), and a hidden member (show: false).
 */
export function applyPersonFixture(ws) {
  ws.members.team.members.push(
    { user: { id: Number(EMPTY_PERSON.id), username: EMPTY_PERSON.name, profilePicture: null } },
    { user: { id: Number(HIDDEN_PERSON.id), username: HIDDEN_PERSON.name, profilePicture: null } },
  );

  ws.store.config.people.push(EMPTY_PERSON.id);
  ws.store.settings.people[EMPTY_PERSON.id] = {
    show: true,
    nameAr: 'رامي',
    form: 'm',
    annual: 30,
    sick: 10,
    home: 2,
  };
  ws.store.settings.people[HIDDEN_PERSON.id] = {
    show: false,
    nameAr: 'كرم',
    form: 'm',
    annual: 30,
    sick: 10,
    home: 2,
  };

  // Fill Arabic name & form for a few people so complete Egyptian Arabic messages can be verified,
  // while leaving Mina Porter (107) empty to verify incomplete message behaviour.
  ws.store.settings.people['101'] = { ...ws.store.settings.people['101'], nameAr: 'نور', form: 'f' };
  ws.store.settings.people['102'] = { ...ws.store.settings.people['102'], nameAr: 'نور حامد', form: 'f' };
  ws.store.settings.people['103'] = { ...ws.store.settings.people['103'], nameAr: 'تيسا', form: 'f' };
  ws.store.settings.people['105'] = { ...ws.store.settings.people['105'], nameAr: 'سناء', form: 'f' };

  ws.timers[EMPTY_PERSON.id] = null;
  ws.timers[HIDDEN_PERSON.id] = null;
}

/**
 * Adds an Arabic ClickUp tag on Tessa's book and an Arabic ClickUp leave type on Tessa's waiting request.
 */
export function withArabicClickUpFields(ws) {
  const book = ws.tasks.digitization.find((t) => t.id === 'tsk_dig_5');
  if (book) {
    book.tags = [...(book.tags || []), { name: 'عاجل' }];
  }
  const lv = ws.tasks.leave.find((t) => t.id === 'lv_waiting_1');
  if (lv) {
    const typeField = lv.custom_fields.find((f) => f.id === 'fld_leave_type');
    if (typeField) {
      typeField.value = 'opt_lv_ar';
      typeField.type_config = {
        options: [
          ...(typeField.type_config?.options || []),
          { id: 'opt_lv_ar', name: 'إجازة عارضة', orderindex: 9 },
        ],
      };
    }
  }
}
