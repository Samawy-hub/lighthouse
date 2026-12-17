# Lighthouse — Project Guide

Lighthouse is a team monitoring PWA. It reads a ClickUp workspace (time entries, running timers, tasks, leave lists) and shows, for each monitored member, live status, tracked time against the daily target, workload, completions, compliance with the work window, and leave.

It is a single-user tool: one manager views it; team members do not log in.

**Active work:** the v2 plan in [docs/v2/PLAN.md](docs/v2/PLAN.md). Progress in [docs/v2/V2_PROGRESS.md](docs/v2/V2_PROGRESS.md), decisions in [docs/v2/DECISIONS.md](docs/v2/DECISIONS.md). Older plans are in `docs/archive/` for reference only.

---

## v2 rules (read before changing anything)

1. Follow section 0 of `docs/v2/PLAN.md`: one branch per phase (`v2-phase-N-<slug>`), Phase Gate before merging into `v2`, never push or merge to `main`.
2. Never rewrite git history, force-push, or change repo visibility.
3. Never commit a real key or token. Run `npm run scan:secrets` before every push.
4. The app is **read-only toward ClickUp**: no create, update or delete calls, no chat messages, no comments.
5. No real team data (names, hours, tasks, chat) in the repo. Tests and docs use fictional data.
6. One logical change per commit, prefixed `audit:`, `fix:`, `feat:`, `test:`, `chore:` or `docs:`.
7. No large refactors for cleanliness.

---

## Product rules

| Rule | Value |
|---|---|
| Work week | Sunday to Thursday (`schedule.workDays`) |
| Time zone | Africa/Cairo |
| Work window (compliance) | 08:00 to 18:00 (`schedule.startTime` / `endTime`) |
| Daily hours | Minimum 6h, maximum 6.5h. Code today has one target, 6.5h (`schedule.dailyTargetHours`); the 6h–6.5h band arrives in v2 Phase 3.1 |
| Member statuses | Working, Break, Offline, No activity, Leave |
| Leave | Approved leave days are deducted from a member's target |
| Holidays | `schedule.publicHolidays` are not working days |

ClickUp task statuses: pre-backlog → backlog → in progress → ready (done) | stopped (rejected) | hold (deferred) | help (needs assistance). Members take their next item from the backlog themselves.

### Score (default weights 40 / 20 / 30 / 10)

```
trackedScore     = min(tracked / 6.5, 1) × 40
tasksWorkedScore = min(tasks / taskBaseline(3), 1) × 20
tasksDoneScore   = ready / (ready + inProgress) × 30    // stopped, hold, help excluded
complianceScore  = min(complianceHours / 6.5, 1) × 10   // hours inside the work window
total            = sum, capped at 100
```

Weights are editable in Settings (`score.weights`). Source: `src/utils/scoreCalculation.js`. v2 Phase 1.2 reviews the formula; Phase 3.3 adds selectable modes with `classic` as default.

### Member card states

1. **Working**: emerald border, pulsing dot, live timer, current task. Over target shows the timer in orange.
2. **Break**: amber border, "On break · Xm", last task dimmed.
3. **Offline**: gray border, "last seen Xh ago".
4. **No activity**: compact, no metrics.
5. **Leave**: purple border, compact, leave badge.

Default sort: Working (score desc) → Break (duration asc) → Offline (last seen asc) → No activity (name) → Leave (name).

---

## Tech stack

- React 18 + Vite 5, JavaScript (no TypeScript)
- Tailwind CSS with CSS custom properties for theme colors; inline styles where values are dynamic
- Zustand (state) + Dexie / IndexedDB (cache, auth, leaves)
- ClickUp REST API polled from the browser (30s, 60s on mobile)
- vite-plugin-pwa (auto update)
- Vitest (unit) + Playwright (e2e, all ClickUp calls mocked)

## Project structure

```
.github/workflows/deploy.yml   GitHub Pages deploy on push to main
public/                        icons, fonts, 404.html (SPA fallback)
scripts/                       scan-secrets.mjs, generate-icons.cjs (+ assets/)
src/
  components/                  auth, cards, layout, modals, table, ui, views
  constants/                   defaults.js (settings), themes, status/project colors
  db/index.js                  Dexie schema
  hooks/                       useClickUpSync (polling), useSettings, useAuth, useTheme, ...
  services/                    clickup.js (API client), sync/ (orchestrator, transform,
                               calculations, projects), taskCache*, baselineService, authService
  stores/useAppStore.js        Zustand store
  utils/                       scoreCalculation, timeFormat, typography (RTL), metricColor,
                               leaveHelpers, settingsValidation, logger
  test/setupTimezone.js        pins unit tests to Africa/Cairo
tests/
  e2e/                         core flow (Phase Gate suite)
  visual/, qa-*, verify-*      wider Playwright suites (mocked data)
  fixtures/, scripts/          mock data, global setup, truth checker
docs/v2/                       v2 plan, progress, decisions
docs/archive/                  older plans and notes
```

## Commands

```bash
npm run dev                               # dev server, http://localhost:5173/lighthouse/
npm run build                             # production build
npm run test:unit                         # unit tests (Cairo time zone is pinned)
npx playwright test tests/e2e             # core e2e (mocked ClickUp)
npm run scan:secrets                      # fails if a real key is in tracked files
```

Phase Gate: `npm run test:unit`, `npm run build`, `npx playwright test tests/e2e`, all green.

---

## Sync and API budget

ClickUp allows 100 requests per minute. Per sync cycle, for the monitored members only:

- running timers: one call per member
- time entries: 3 calls (90-day window in 30-day chunks, a ClickUp limit)
- tasks: filtered `/team/{id}/task?assignees[]=…&date_updated_gt=…`, a few pages
- baseline (3-month averages): cached 24h
- full task history: first launch only, throttled to 1 request per 600 ms, refreshed weekly

About 13–16 calls per cycle, roughly 26–32 per minute at a 30s interval. v2 Phase 1.3 re-measures this.

## Settings

`useSettings()` returns `{ settings, updateSettings, resetSettings, getSetting, setSetting }`, stored in localStorage key `lighthouse_settings`. Structure and defaults: `src/constants/defaults.js`.

Key settings: `team.membersToMonitor`, `clickup.projectsToTrack`, `clickup.leaveListId`, `schedule.*`, `thresholds.breakGapMinutes` (5), `thresholds.offlineMinutes` (60), `sync.intervalMs` (30000), `score.weights`, `display.theme` (`trueBlack` | `noirGlass`), `display.defaultView` (`grid` | `list`).

Settings flow: localStorage → `useSettings` → `useClickUpSync` (pushes score weights to the store) → sync orchestrator and `calculations.js` → `App.jsx` filters members by `team.membersToMonitor`. The Zustand store is the source of truth for every screen, and all screens follow the store's date range.

Date rules: "today" means `dateRange.preset === 'today'` or no start date. Ranges are ISO dates (`YYYY-MM-DD`). Time comparisons use Cairo local time. Working days respect `workDays` and `publicHolidays`; a member's target is the daily target × working days after leave.

---

## Code patterns

- **Time display:** always `formatHoursToHM` / `formatMinutesToHM` from `utils/timeFormat` (e.g. `6h 27m`), never raw `{value}h`.
- **Arabic text:** `getAdaptiveFontFamily(text)` from `utils/typography` for any text that comes from ClickUp; numbers use `tabularNumberStyle`.
- **Metric colors:** `getMetricColor` / `getMetricColorClass` from `utils/metricColor`: 0–29 red, 30–49 orange, 50–69 amber, 70–99 green, 100 white, over 100 (time) overwork.
- **Logging:** `logger` from `utils/logger` (`[Lighthouse]` prefix; `debug` only in dev). Never log keys.
- **Theme colors:** CSS variables (`--color-bg-primary`, `--color-text-secondary`, `--color-border`, …) or Tailwind aliases (`bg-th-bg`, `text-th-text`, …). Accent is white in True Black; green is only for the Working status and the 70–99% range.
- **Touch targets:** at least 44×44 px.
- **Modals:** Escape closes, body scroll locked while open, click on backdrop closes.

---

## Deployment and security

- Hosting today: GitHub Pages from `main`, `base: '/lighthouse/'`. The repo is public.
- The ClickUp key is entered on the login screen and stored in the browser (IndexedDB). It is not bundled into the build: the deploy workflow passes no secrets, and the `VITE_CLICKUP_*` values in `.env.local` are read only in dev mode.
- Because the key lives in the browser, anyone with access to that browser can read it. v2 Phase 5 moves the key to a small backend (proxy mode); until then the app runs in direct mode.
- Hosting may move to Cloudflare or Firebase; v2 Phase 1.9 compares the options. Nothing is deployed by the executor.
