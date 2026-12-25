import { withDefaults } from '../../rules/settings.js';

export const NEW_PERSON = withDefaults({ people: { new: {} } }).people.new;

export const FORMS = [
  ['f', 'Feminine'],
  ['m', 'Masculine'],
];

export const lacksName = (person) => !person.nameAr.trim();

/** What is still missing before anything can be written to them, or ''. */
export function missingOf(person) {
  return [lacksName(person) && 'Arabic name', !person.form && 'form'].filter(Boolean).join(' and ');
}
