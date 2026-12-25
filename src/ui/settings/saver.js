import { validateSettings } from '../../rules/settings.js';
import * as api from '../../data/api.js';
import { applySettings } from '../../data/sources.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves changes one request at a time; changes made meanwhile wait and go out together.
 * `draft` is what the page shows until the server has it, null when there is nothing to save.
 * It goes out with the version it was made on, so a change from another device is never overwritten.
 */
export function createSaver({ send, apply }) {
  let state = { state: 'idle', code: null, errors: [], draft: null };
  let version = null;
  let isSending = false;
  const listeners = new Set();

  function set(next) {
    state = { code: null, errors: [], ...next };
    for (const listener of listeners) listener();
  }

  async function flush() {
    if (isSending) return;
    isSending = true;
    while (state.draft) {
      const settings = state.draft;
      set({ state: 'saving', draft: settings });
      try {
        const answer = await send({ version, settings });
        version = answer.version;
        const waiting = state.draft === settings ? null : state.draft;
        apply(settings, version);
        set({ state: waiting ? 'saving' : 'saved', draft: waiting });
      } catch (error) {
        const info = error?.body?.error;
        if (error?.code === 'conflict' && info?.settings) {
          // An answer can be lost after the save: then the settings are the ones sent.
          const isOurs = same(info.settings, settings);
          const waiting = isOurs && state.draft !== settings ? state.draft : null;
          version = info.version;
          apply(info.settings, info.version);
          set({ state: isOurs ? 'saved' : 'conflict', draft: waiting });
        } else {
          const isRefused = error?.code === 'bad_request';
          set({
            state: 'failed',
            code: error?.code ?? 'offline',
            errors: info?.errors ?? [],
            draft: isRefused ? null : state.draft,
          });
          break;
        }
      }
    }
    isSending = false;
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** `edit` makes the new settings from the shown ones; `store` is {settings, version}. Gives what is wrong with them. */
    change(edit, store) {
      const shown = state.draft ?? store.settings;
      const checked = validateSettings(edit(shown));
      if (!checked.ok) return checked.errors;
      if (same(checked.value, shown)) return [];
      if (!state.draft) version = store.version;
      set({ ...state, draft: checked.value });
      flush();
      return [];
    },
    retry: flush,
    /** Takes the message away; a draft that is not saved stays. */
    dismiss: () => set({ state: state.draft ? 'waiting' : 'idle', draft: state.draft }),
  };
}

/** One for the page, so that a save goes on when the screen is left. */
export const saver = createSaver({
  send: (body) => api.send('settings', body, { method: 'PUT' }),
  apply: applySettings,
});
