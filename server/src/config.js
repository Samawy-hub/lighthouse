/** Reads and checks the ClickUp configuration, which is kept in Worker secrets because the repo is public. */

const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const KINDS = ['books', 'services', 'projects', 'counts', 'leave', 'home'];

/** Its message names the setting that is wrong, never the value. */
export class NotSetUp extends Error {}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function need(ok, name) {
  if (!ok) throw new NotSetUp(`Missing or wrong: ${name}`);
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null; // the parser's own message quotes the text, so it is dropped
  }
}

export function readConfig(env) {
  need(isText(env.CLICKUP_API_KEY), 'CLICKUP_API_KEY');
  const config = parse(env.CLICKUP_CONFIG);
  need(config, 'CLICKUP_CONFIG');
  need(isText(config.team), 'team');
  need(isText(config.owner), 'owner');
  need(Array.isArray(config.people) && config.people.every(isText), 'people');
  for (const name of FIELDS) need(isText(config.fields?.[name]), `fields.${name}`);
  need(Array.isArray(config.lists) && config.lists.length > 0, 'lists');
  config.lists.forEach((list, i) => {
    for (const name of ['key', 'id', 'name']) need(isText(list?.[name]), `lists[${i}].${name}`);
    need(KINDS.includes(list.kind), `lists[${i}].kind`);
    need(Array.isArray(list.waiting) && list.waiting.every(isText), `lists[${i}].waiting`);
  });
  need(new Set(config.lists.map((list) => list.key)).size === config.lists.length, 'lists: a key is used twice');
  return config;
}

export function listByKey(config, key) {
  return config.lists.find((list) => list.key === key);
}

export function listsOfKind(config, kind) {
  return config.lists.filter((list) => list.kind === kind);
}
