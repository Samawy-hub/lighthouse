import { cairoDay } from '../rules/time.js';

function toMs(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDay(v) {
  const ms = toMs(v);
  return ms == null ? null : cairoDay(ms);
}

function findField(raw, fieldId) {
  if (!fieldId || !Array.isArray(raw?.custom_fields)) return null;
  const target = String(fieldId);
  return raw.custom_fields.find((f) => f && String(f.id) === target) || null;
}

function dropdownName(field) {
  if (!field || field.value == null || field.value === '') return null;
  const options = field.type_config?.options;
  if (!Array.isArray(options)) return null;

  const val = field.value;
  if (typeof val === 'string') {
    const byId = options.find((opt) => opt && String(opt.id) === val);
    if (byId && typeof byId.name === 'string') return byId.name;
  }

  if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) {
    const idx = Number(val);
    const byIndex = options.find((opt) => opt && Number(opt.orderindex) === idx);
    if (byIndex && typeof byIndex.name === 'string') return byIndex.name;
  }

  return null;
}

export function toEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const start = toMs(raw.start);
  const duration = toMs(raw.duration);
  let end = null;
  if (duration == null || duration >= 0) {
    end = toMs(raw.end);
    if (end == null && start != null && duration != null && duration >= 0) {
      end = start + duration;
    }
  }

  let task = null;
  if (raw.task && typeof raw.task === 'object' && raw.task.id != null) {
    task = {
      id: String(raw.task.id),
      name: typeof raw.task.name === 'string' ? raw.task.name : '',
      listName: typeof raw.task_location?.list_name === 'string' ? raw.task_location.list_name : '',
      status: typeof raw.task.status?.status === 'string' ? raw.task.status.status : '',
    };
  }

  return {
    id: raw.id != null ? String(raw.id) : '',
    user: raw.user?.id != null ? String(raw.user.id) : null,
    start,
    end,
    task,
  };
}

export function toTask(raw, listKey, fields = {}, listKind = null) {
  const key = typeof listKey === 'object' && listKey !== null ? listKey.key : listKey;
  const kind =
    listKind !== null && listKind !== undefined
      ? listKind
      : typeof listKey === 'object' && listKey !== null
        ? listKey.kind ?? null
        : null;

  const assignees = Array.isArray(raw?.assignees)
    ? raw.assignees.filter((a) => a && a.id != null).map((a) => String(a.id))
    : [];

  const tags = Array.isArray(raw?.tags)
    ? raw.tags
        .map((t) => (typeof t === 'string' ? t : t?.name))
        .filter((s) => typeof s === 'string')
    : [];

  const action = dropdownName(findField(raw, fields?.action));

  const projectField = findField(raw, fields?.project);
  let projectId = null;
  if (projectField && Array.isArray(projectField.value) && projectField.value.length > 0) {
    const first = projectField.value[0];
    if (first && first.id != null) projectId = String(first.id);
  }

  const titleField = findField(raw, fields?.bookTitle);
  const bookTitle =
    titleField && typeof titleField.value === 'string' && titleField.value.trim() !== ''
      ? titleField.value
      : null;

  return {
    id: raw?.id != null ? String(raw.id) : '',
    name: typeof raw?.name === 'string' ? raw.name : '',
    url: typeof raw?.url === 'string' ? raw.url : '',
    listKey: key != null ? String(key) : '',
    listKind: kind,
    status: typeof raw?.status?.status === 'string' ? raw.status.status : '',
    statusType: typeof raw?.status?.type === 'string' ? raw.status.type : '',
    assignees,
    due: toDay(raw?.due_date),
    priority: typeof raw?.priority?.priority === 'string' ? raw.priority.priority : null,
    tags,
    action,
    projectId,
    bookTitle,
    updatedAt: toMs(raw?.date_updated),
  };
}

export function toLeave(raw, { fields = {}, home = false, loggedHere = false } = {}) {
  const id = raw?.id != null ? String(raw.id) : '';
  const url = typeof raw?.url === 'string' ? raw.url : '';
  const rawStatus = typeof raw?.status?.status === 'string' ? raw.status.status.trim().toLowerCase() : '';
  const state =
    rawStatus === 'approved'
      ? 'approved'
      : rawStatus === 'rejected'
        ? 'rejected'
        : 'waiting';

  const type = dropdownName(findField(raw, fields?.leaveType));
  const from = toDay(findField(raw, fields?.leaveStart)?.value);
  const rawTo = toDay(findField(raw, fields?.leaveEnd)?.value);
  const to = from != null && rawTo == null ? from : rawTo;
  const filedAt = toMs(raw?.date_created);
  const isHome = Boolean(home);
  const isLoggedHere = Boolean(loggedHere);

  const dateProblem = from == null || (to != null && to < from) ? 'dates' : null;

  const assignees = Array.isArray(raw?.assignees)
    ? [...new Set(raw.assignees.filter((a) => a && a.id != null).map((a) => String(a.id)))]
    : [];

  if (assignees.length === 0) {
    return [
      {
        id,
        url,
        user: null,
        type,
        from,
        to,
        state,
        filedAt,
        home: isHome,
        loggedHere: isLoggedHere,
        problem: 'person',
      },
    ];
  }

  return assignees.map((user) => ({
    id,
    url,
    user,
    type,
    from,
    to,
    state,
    filedAt,
    home: isHome,
    loggedHere: isLoggedHere,
    problem: dateProblem,
  }));
}

export function toMember(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw.user && typeof raw.user === 'object' ? raw.user : raw;
  if (u.id == null) return null;
  const id = String(u.id);
  const name =
    typeof u.username === 'string' && u.username.trim()
      ? u.username.trim()
      : typeof u.name === 'string'
        ? u.name.trim()
        : '';
  const first = name ? name.split(/\s+/)[0] : '';
  const photo =
    typeof u.profilePicture === 'string' && u.profilePicture
      ? u.profilePicture
      : typeof u.photo === 'string' && u.photo
        ? u.photo
        : null;
  return { id, name, first, photo };
}
