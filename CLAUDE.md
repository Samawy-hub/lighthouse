# Lighthouse — Project Guide

Lighthouse is a single-user dashboard for leading a remote book-digitization, audiobooks, and publishing-services team in ClickUp. The page runs on the device (React 18, Vite 5, plain CSS, Dexie) and reads named sources through one Cloudflare Worker, which signs one allowed email in with Google. The Worker guards the ClickUp key, stores shared settings and history in D1, runs every 10 minutes to record action changes, count long lists, and run standing rules, and performs three explicit writes.

- **Design spec:** [docs/superpowers/specs/2026-12-25-lighthouse-dashboard-design.md](docs/superpowers/specs/2026-12-25-lighthouse-dashboard-design.md)
- **Implementation plan:** [docs/superpowers/plans/2026-12-25-lighthouse-dashboard.md](docs/superpowers/plans/2026-12-25-lighthouse-dashboard.md)
- When plan and spec differ, the plan's "Corrections to the spec" win, then the spec.

## Global constraints

- **Public repo:** no real names, book titles, emails, workspace, list, field, or user IDs in code, tests, docs, commits, or logs. All configuration and secrets live in Cloudflare Worker secrets (`CLICKUP_API_KEY`, `CLICKUP_CONFIG`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, `APP_ORIGIN`). Test data is invented.
- **Frozen UI:** prototype 15's look and behaviour are frozen (with the spec's listed differences). Never copy the prototype file, its photos, or its path into the repository.
- **Languages:** interface in English; member messages in Egyptian Arabic copied character-for-character from spec §6 Messages.
- **Time zone:** always `Africa/Cairo` by name; never a fixed offset and never the device's local zone.
- **Free-plan limits:** Cloudflare Workers 10 ms CPU and 50 outgoing requests per run. ClickUp 100 requests/min for the key. `/api/live` takes about 60 for 7 people, however many devices are open. The page asks it for timers, today's entries and changed tasks; the full lists, older entries and members are read by each device and add to that.
- **Exactly three ClickUp writes:**
  1. Send a private chat message.
  2. Change a leave request's status to approved or rejected.
  3. Create an approved leave request.
  No other POST, PUT, or DELETE to ClickUp is allowed.
- **Privacy:** message text is never stored on the server and never logged. The ClickUp API key never leaves the Worker.
- **Pure rules:** `src/rules/` has no imports from outside `src/rules/`, no browser or Node APIs except `Intl`, and never reads the clock (`now` is always a parameter). The Worker imports it by relative path.
- **Accessibility and layout:** 4.5:1 text contrast, 44 px touch targets, full keyboard navigation, widths 390 / 820 / 1440 px, dark and light themes.
- **Tests:** never call ClickUp or Cloudflare.
- **Branches:** `main` serves the old site until release. New work integrates on `v3` via `task/lh-NN-<slug>` branches and does not touch `main`.

## File map

| Path | Holds |
|---|---|
| `src/rules/` | Pure rules (`time`, `settings`, `hours`, `live`, `stuck`, `services`, `leave`, `messages`, `standing`) + `__tests__/` |
| `src/utils/` | `timeFormat.js` and `typography.js` (Figtree + IBM Plex Sans Arabic) + `__tests__/` |
| `src/data/` | `api` (Worker client), `device` (Dexie), `normalize` (ClickUp → shapes), `live` (when to ask `/api/live`), `clock` (the server's time), `sources` (what is read, and what it means), `outbox` (undo and unsent) |
| `src/model/` | `team`, `books`, `leaves` (screen view models, no JSX) |
| `src/ui/` | `App`, `Header`, `parts/`, `today/`, `week/`, `leaves/`, `settings/`, `person/` |
| `src/styles/app.css` | Stylesheet |
| `server/src/` | Worker (`index`, `signin`, `guard`, `config`, `clickup`, `store`, `read`, `record`, `writes`, `rules`) |
| `server/migrations/` | D1 schema, applied in order before a deploy (`server/test/d1.mjs` adapts `node:sqlite` for tests) |
| `tests/app/` | Playwright end-to-end specs against `fake-api.js` |

## Checks

Run before every push (Node 22.13+):

```bash
npm run test:unit      # Vitest unit tests (Africa/Cairo pinned)
npm run test:server    # Worker tests via node --test and node:sqlite
npm run build          # Production build into dist/
npm run scan:secrets   # Fails if a real key appears in tracked or untracked files
npm run test:e2e       # Playwright in Chromium, WebKit and Firefox, about 15 min with 6 workers. LH_BROWSERS=chromium for one
```
