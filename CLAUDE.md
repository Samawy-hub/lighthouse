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
| Daily hours | Band: `schedule.minDailyHours` 6h to `schedule.maxDailyHours` 6.5h (`dailyTargetHours` is a legacy alias of the max). Below min = under target, inside = on target, above max = overtime (`utils/hoursBand.js`) |
| Member statuses | Working, Break, Offline, No activity, Leave |
| Leave | Approved leave days are deducted from a member's working days. A half day (Requested Days below 1, or a type/tag with "half" / "نصف") counts 0.5. A range with no working day has a zero target and never gives NaN |
| Holidays | `schedule.publicHolidays` are not working days |

Task status classification (`utils/taskStatus.js`, Settings → Score → Task statuses), used by member scores and project cards alike:
1. A per-status choice in Settings (`clickup.statusRules.statuses`: done / progress / excluded) wins.
2. Names with the whole words stop, stopped, hold, on hold, help, block, blocked are excluded (not in the completion denominator).
3. Exact names complete, completed, done, closed are done.
4. ClickUp status type in `clickup.statusRules.doneTypes` (default `closed`, `done`) is done.
5. Without a type, names containing complete / done / ready are done. Everything else is in progress.

### Score (Settings → Score → Score formula, `score.mode`)

All member and team numbers come from `src/utils/teamScore.js` (store, dashboard and sync share it).

```
classic (default, weights from Settings, default 40/20/30/10, target = daily max 6.5h):
  trackedScore     = min(tracked / (max × days), 1) × w.trackedTime
  tasksWorkedScore = min(tasks / (taskBaseline × days), 1) × w.tasksWorked
  tasksDoneScore   = done / completionDenominator × w.tasksDone     // excluded statuses left out
  complianceScore  = min(complianceHours / (max × days), 1) × w.compliance
  total            = sum, capped at 100
v2 (fixed 40/15/35/10, target = daily min 6h): same parts; a day inside the band gets full
  time credit and extra hours earn nothing more.
indicators: no combined score; the headline is hours ÷ (min × days); ranking uses it.
days = member working days after leave (can be 0 or fractional).
Team completion = Σ done ÷ Σ completionDenominator (same rule as members, A-019).
complianceHours = minutes inside schedule.startTime–endTime, clipped to the selected range.
```

Projects: `clickup.projectsToTrack` holds lists or folders `{ id, type, name, displayName, color }` (`utils/trackedProjects.js`). With entries, project cards group work under them (a list match beats its folder) and the rest under "Other"; empty = group by list name. Old plain list IDs migrate in place.

Members: `team.membersToMonitor` is picked in Settings → Team; empty = everyone in the workspace. No member IDs live in code. App admin = ClickUp workspace owner or admin role.

### At-risk tasks (Settings → At-risk, `risk.*`)

`services/risk/atRisk.js` (pure rules) and `riskData.js` (fetch + IndexedDB cache, key `riskData`), run by
`hooks/useAtRisk.js` every `risk.refreshMinutes` while visible. Only open tasks in a "progress" status (not in
`risk.parkedStatuses`) of monitored members count. Signals: overdue = high; due within `dueSoonWorkingDays` and no
tracked time for `coldWorkingDays` = medium; tracked ≥ `estimateWarnPercent` / `estimateHighPercent` of the estimate
= low / medium; no status change for `stuckWorkingDays` = low (3× = medium); every assignee on approved leave for the
next `leaveLookaheadWorkingDays` = low (medium if due before they return). Two medium+ signals = high. UI:
`components/risk/*` (panel, full list, card badge), task list filter. All requests are GET.

## Settings

`useSettings()` returns `{ settings, updateSettings, resetSettings, getSetting, setSetting }` from ONE shared store (every component sees a change at once), saved in localStorage key `lighthouse_settings`. Structure and defaults: `src/constants/defaults.js`.

Key settings: `team.membersToMonitor`, `clickup.projectsToTrack`, `clickup.leaveListId`, `schedule.*`, `thresholds.breakGapMinutes` (5), `thresholds.offlineMinutes` (60), `sync.intervalMs` (30000), `score.weights`, `display.theme` (`trueBlack` | `noirGlass`), `display.defaultView` (`grid` | `list`).

Settings flow: localStorage → `useSettings` → `useClickUpSync` (pushes score weights to the store) → sync orchestrator and `calculations.js` → `App.jsx` filters members by `team.membersToMonitor`. The Zustand store is the source of truth for every screen, and all screens follow the store's date range.

Date rules: "today" means `dateRange.preset === 'today'` or no start date. Ranges are ISO dates (`YYYY-MM-DD`). Time comparisons use Cairo local time. Working days respect `workDays` and `publicHolidays`; a member's band is min/max × working days after leave.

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

- Hosting today: GitHub Pages from `main`. The repo is public. Base path from `VITE_BASE` (default `/lighthouse/`, `/` on an own domain); the 404 redirect page is generated for it (`config/build.js`).
- Two modes (`VITE_API_MODE`, read by `src/services/apiTransport.js`, which every ClickUp call goes through and which refuses any method but GET):
  - `direct` (default): the browser calls ClickUp with the key typed at sign-in, kept in IndexedDB (`authUser`) on that device only. Settings keep no copy (A-076).
  - `proxy`: the browser calls the Lighthouse API (`server/`, Cloudflare Worker) at `VITE_API_URL` with a Bearer access token; the ClickUp key is a Worker secret. Sign-in asks only for the token; the server names the workspace (`/api/config`).
- The server forwards only allow-listed GET paths for its own workspace (`server/src/allowList.js`; keep it in step with new ClickUp calls), compares the token's SHA-256 in constant time, allows only `ALLOWED_ORIGINS`, and shares identical answers for `CACHE_SECONDS`.
- The build adds a Content Security Policy: scripts from self only, data calls only to ClickUp (direct) or the API origin (proxy). Do not add inline scripts to `index.html`.
- The deploy workflow passes no secrets; it reads `VITE_API_MODE`, `VITE_API_URL`, `VITE_BASE` from repository variables. Deploy steps in Arabic: `docs/DEPLOY.md`. Nothing is deployed by the executor.
- Tests: `npm run test:server` (node:test, no dependencies) besides the unit and e2e suites.
