/** Equal questions of the pages share one answer. The copies are raw bytes, never parsed here, and are gone with the object. */

import { ClickUpError } from './clickup.js';

const MINUTE_MS = 60 * 1000;
const COPY_MS = 5 * MINUTE_MS; // must stay under KEEP_MS in live.js: a page needs every change since its copy
const KEPT_MS = { members: COPY_MS, list: COPY_MS, tasks: COPY_MS, entries: MINUTE_MS }; // the others are never shared
const TOGETHER_MS = MINUTE_MS / 2; // the pages of one list are read within this time
const MAX_BYTES = 32 * 1024 * 1024; // the object has 128 MB

const inOrder = (values) => [...values].sort();

/** Equal questions give the same {group, page}; null when the answer is not shared. A list's pages are one group. */
export function questionOf(name, { path, query = {} }, now) {
  if (!Object.hasOwn(KEPT_MS, name)) return null;
  if (name === 'entries' && query.end_date >= now) return null; // that day still goes on
  const { page = null, ...rest } = query;
  if (name === 'entries') rest.assignee = inOrder(rest.assignee.split(','));
  if (name === 'tasks') rest['statuses[]'] = inOrder(rest['statuses[]']);
  return { group: JSON.stringify([path, rest]), page, keepMs: KEPT_MS[name] };
}

/** `size` is null while the read is under way. */
const isCopy = ({ size }) => size !== null;
const readsOf = ({ reads }) => [...reads.values()];
const startOf = (group) => Math.min(...readsOf(group).map(({ startedAt }) => startedAt));
const sizeOf = (group) => readsOf(group).reduce((sum, { size }) => sum + size, 0);

/** What is under way stays: others wait for it, and it is new. */
function dropCopies({ reads }) {
  for (const [page, read] of reads) if (isCopy(read)) reads.delete(page);
}

export class SharedReads {
  constructor() {
    this.groups = new Map(); // group → {keepMs, reads: page → {startedAt, size, answer: the promise of {bytes, headers}}}
  }

  /** The read that answers this question too, or null. */
  find({ group, page }) {
    return this.groups.get(group)?.reads.get(page) ?? null;
  }

  /** Sends the question. `send` gives the Response. */
  begin({ group: name, page, keepMs }, now, send) {
    const group = this.groups.get(name) ?? { keepMs, reads: new Map() };
    this.groups.set(name, group);
    if (now - startOf(group) > TOGETHER_MS) dropCopies(group);
    const read = { startedAt: now, size: null, answer: null };
    group.reads.set(page, read);
    read.answer = this.take(group, page, read, send);
    return read;
  }

  async take({ reads }, page, read, send) {
    try {
      const res = await send();
      const bytes = await res.arrayBuffer().catch(() => { throw new ClickUpError('clickup_down', res.status); });
      if (bytes.byteLength > MAX_BYTES) reads.delete(page);
      else read.size = bytes.byteLength;
      this.sweep(Date.now());
      return { bytes, headers: res.headers };
    } catch (error) {
      reads.delete(page);
      throw error;
    }
  }

  /** Drops the copies that are over, and the oldest groups when all together are too large. */
  sweep(now) {
    for (const group of this.groups.values()) if (now - startOf(group) >= group.keepMs) dropCopies(group);
    const oldest = [...this.groups.values()].sort((a, b) => startOf(a) - startOf(b));
    let total = oldest.reduce((sum, group) => sum + sizeOf(group), 0);
    while (total > MAX_BYTES) {
      const group = oldest.shift();
      total -= sizeOf(group);
      dropCopies(group);
    }
    for (const [name, { reads }] of this.groups) if (!reads.size) this.groups.delete(name);
  }
}
