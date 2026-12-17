# Lighthouse v2 — Audit

Phase 1 of `docs/v2/PLAN.md`. Read-only review of the v2 baseline (`v2` after Phase 0).
Nothing in this document changes code; fixes are scheduled in the phase named on each finding.

Severity: **Critical** = wrong data shown as truth or security exposure · **High** = wrong numbers in normal use ·
**Medium** = wrong in edge cases or a real maintenance risk · **Low** = polish.

Evidence sources: code reading, unit/e2e runs, the screen capture spec (`tests/audit/screens.spec.js`),
and aggregate, read-only checks against a real ClickUp workspace (counts and status types only; no
names, hours or task data were copied into this repository).

---

## 1.0 The "No activity" flicker (reported bug)

### A-001 — API failures are written to the dashboard as "nobody worked today" — **Critical** → Phase 2

**Symptom (reported):** every few minutes the whole team turns to "No activity" for 2–3 seconds, then comes back.

**Root cause (confirmed):**

1. `src/services/clickup.js:201-219` — `getTimeEntries()` catches every error (429, 5xx, network) and returns `[]`.
2. `src/services/clickup.js:134-146` — `getRunningTimer()` catches every error and returns `null`.
   `src/services/sync/orchestrator.js:260-286` does the same a second time.
3. `src/services/sync/orchestrator.js:404-421` — in poll mode today's chunk is never cached (by design), so each
   30 s poll fetches it fresh. If that one request fails, `allTimeEntries` is `[]` and the running timer map is empty.
4. `src/services/sync/calculations.js:23-36` — `deriveStatus(null, [])` returns `'noActivity'` for every member.
5. `src/hooks/useClickUpSync.js:593-618` — the result is treated as a successful sync: `bulkUpdateMembers()` writes it
   to IndexedDB, `batchSyncUpdate()` renders it, and the daily snapshot is saved.
6. The hook's own network-error branch (`useClickUpSync.js:~655`, "UI continues working with last known state")
   never runs, because the error never reaches it.
7. The next successful poll (30 s later, or sooner if a member card refreshes) restores the real state → flicker.

**Most likely trigger:** rate limiting. One poll costs about 10–18 requests (see 1.3); each open tab or device polls
on its own with the same key. Two or three open screens approach ClickUp's per-token limit (100 requests/minute on
most plans), and `checkRateLimit()` (`clickup.js:53-72`) only logs a warning at 80 — it never waits.

**Partial failure variant:** if only one member's timer call fails, that member flips from Working to Break/Offline
for one poll.

**Visual evidence:** `mobile-trueBlack-03-member-modal.png` (audit capture) shows all members as "No Activity" and 0 %
right after a sync that returned no data, while `desktop-trueBlack-01-dashboard-grid.png` (before the sync) shows the
seeded statuses.

**Fix (Phase 2):**
- API helpers throw (or return a typed failure) instead of returning empty data.
- Orchestrator: if today's entries fail, abort the poll and keep the last known state; if one timer fails, keep that
  member's previous status and mark it stale.
- Respect `429` + `Retry-After`; add a real request budget (wait when the minute window is full).
- Show a small "data is stale since hh:mm" hint instead of rewriting the team.
- Regression test: orchestrator with `clickup` mocked to throw / return 429 must not produce `noActivity`.

### A-002 — Reconnect handler does nothing — **Medium** → Phase 2
`useClickUpSync.js:843-871` logs "Triggering sync after reconnection" but the body is an empty workaround; the
dashboard waits for the next interval. Fix: expose a `syncNow()` from the hook and call it on reconnect.

---

## 1.1 Data correctness

### A-010 — Done tasks decided by status *name*, not status *type* — **High** → Phase 3
`src/services/sync/calculations.js:205-221`. A task counts as done only if its type is `closed` or its name contains
"complete", "done" or "ready". The real workspace uses several statuses whose ClickUp type is `done`
(review / QC steps after the member's own work, and a "rejected" state). These count as *in progress*, so finished work
waiting for review lowers the completion score (see SCORE_ANALYSIS scenario 8: 87.7 → 67.7).
Exclusions (`stop`, `hold`, `help`, `block`) are substring matches too, so any status name containing those letters is
excluded by accident.
**Fix:** classify by ClickUp status type first, then let the admin map each status in Settings
(Done / In progress / Excluded). Default: `closed` and `done` types = done.

### A-011 — Cross-midnight entries are counted in full — **High** → Phase 2
`orchestrator.js:475-482` keeps any entry that *overlaps* the range, and tracked hours sum the whole entry. An entry
from 23:00 to 01:00 adds 2 h to both days; a timer started yesterday and still running adds all elapsed time to today.
**Fix:** clip each entry to `[rangeStart, min(rangeEnd, now)]` before summing (one helper, used by tracked,
compliance and breaks).

### A-012 — Overwork flag uses a single-day target on multi-day ranges — **Medium** → Phase 3
`src/services/sync/transform.js:131` — `isOverworking = tracked > target`, where `target` is the daily target. On a
week view almost everyone is "overworking". **Fix:** compare against `target × memberWorkingDays`, and against the
6.5 h upper band per day (Phase 3.1).

### A-013 — A member on leave still gets a full-day target — **High** → Phase 3
`orchestrator.js:228-243` — `memberWorkingDays = Math.max(workingDays - leaveDays, 1)`. On a one-day view a member on
leave keeps 1 working day: 6.5 h target, low score, and their target is added to the team total.
**Fix:** allow 0 working days; a member with 0 is shown as "Leave" and left out of team targets and averages.

### A-014 — Half-day leave is not supported — **Medium** → Phase 3
`countLeaveDaysInRange` counts whole days only. A half day scores 53 (SCORE_ANALYSIS scenario 6).
**Fix:** read a half-day marker from the leave task (tag or custom field, chosen in Settings) and scale the target.

### A-015 — Weekend-only ranges still get a target — **Low** → Phase 3
`calculateWorkingDays` (`calculations.js:384`) returns at least 1. Viewing a Friday shows everyone under target.

### A-016 — Compliance window ignores minutes — **Low** → Phase 3
`src/utils/scoreCalculation.js:132-135` parses only the hour, so `08:30` behaves as `08:00`.

### A-017 — Store re-scores with a different target and a guessed compliance — **Medium** → Phase 2
`src/stores/useAppStore.js:290-299` and `329-336` call `calculateMemberScore` without `targetHours` (always 6.5 h) and
with `complianceHours ?? tracked × 0.85`. The score shown can differ from the score computed in `transform.js`, which
uses the Settings target. **Fix:** pass the same inputs, or keep the transform score and only re-weight.

### A-018 — Default weights are unusable — **Medium** → Phase 2
`scoreCalculation.js:40-56` — when `weights` is not passed, it destructures camelCase keys from `SCORE_WEIGHTS`, which
uses UPPER_CASE keys, so every component is `NaN`. Today every caller passes weights, but `transform.js:117` passes
`settings?.score?.weights`, which is `undefined` if settings fail to load. **Fix:** normalize keys; unit test the
no-weights call.

### A-019 — Team completion and member completion use different denominators — **Low** → Phase 3
Member: `done / completionDenominator` (excluded statuses removed). Team: `done / totalTasks`. The team figure is
always lower than the average of its members.

### A-020 — Truth checker cannot run against the real team as it stands — **Medium** → Phase 3.4
`tests/scripts/truth-checker.js` compares what the dashboard shows with raw ClickUp data. Its member list
(lines 59-68) is hard-coded and, since Phase 0, uses fictional names, so it no longer matches real cards by name. It
also prints the first characters of the key (line 293).
**Fix:** read the monitored members from a git-ignored `tests/scripts/members.local.json` (or from the running
dashboard), match by ClickUp ID, never print any part of the key, and clip entries the same way as A-011.

**How to run it locally (after the Phase 3.4 change):**
1. Put the key and workspace ID in `.env.local` (git-ignored): `VITE_CLICKUP_API_KEY=...`, `VITE_CLICKUP_TEAM_ID=...`.
2. `npm run dev` in one terminal and sign in once.
3. `node tests/scripts/truth-checker.js --range yesterday` (also `last-week`, `last-month`; no flag = today).
4. Exit code 0 = dashboard matches ClickUp within one minute; the report goes to `tests/results/` (git-ignored).
The checker only sends GET requests to ClickUp.

### A-021 — Cairo daylight-saving time — **Low**, no change needed
Day boundaries are built with local `Date` (`setHours(0,0,0,0)`) and tests pin `Africa/Cairo` (Phase 0), so the DST
switch moves the boundary with the wall clock as intended.

---

## 1.2 Score

See `docs/SCORE_ANALYSIS.md` (nine simulated scenarios, a recommended formula, and a "four separate indicators"
alternative). Headline: the formula rewards hours over output (9 h with two of three tasks done = 90; one big task all
day = 57), counts review-stage work as not done, and punishes half-day leave.

---

## 1.3 ClickUp request budget

Per poll (default every 30 s, today view):

| Call | Count |
| --- | --- |
| Running timer, one per monitored member | N (8 in the reference setup) |
| Time entries for today, all member IDs | 1 |
| Filtered team tasks, paged | 1 + extra pages |
| Task details fallback for a running task missing from the task list | 0 – N |
| **Total** | **≈ 10 – 18** |

That is 20–36 requests a minute **per open screen**. Leave and WFH lists are fetched once a day. A full sync (date
change, first load) adds one time-entry call per 30-day chunk.

**Findings**
- **A-030 — No real throttling — High → Phase 2.** `checkRateLimit()` counts and warns, never waits; `Retry-After`
  is ignored. Directly feeds A-001.
- **A-031 — Every device polls separately — Medium → Phase 5.** Three screens triple the load on one key. The Phase 5
  backend should poll once and serve all screens.
- **A-032 — 8 sequential-or-parallel timer calls — Low → Phase 5.** ClickUp has no bulk "current timer" endpoint; the
  backend can poll timers less often (e.g. 60 s) than the UI refreshes.

---

## 1.4 Performance

- **A-050 — One 597 KB JS chunk (164 KB gzip) — Medium → Phase 7.** No route or modal splitting. Lazy-load the
  member modal, Settings and charts (Recharts is the largest dependency).
- **A-051 — Fonts not precached — Low → Phase 7.** `vite.config.js:52` `globPatterns` omits `otf/ttf`; the display
  font loads from the network each cold start, and offline it falls back.

---

## 1.5 Security & privacy

- **A-070 — API key lives in the browser — High → Phase 5.** Stored in IndexedDB (`authUser`) and used directly from
  the page; anyone with the device or an XSS can read it. Planned move to a small backend.
- **A-071 — No Content Security Policy — Medium → Phase 5.** `index.html` has no CSP. Add one that allows only self,
  the fonts and `api.clickup.com` (later: the backend origin).
- **A-072 — Leaked key removed, history kept — done in Phase 0** (D-004). The old key was rotated by the owner.
- **A-074 — What Phase 6 would send to an AI provider — note.** Chat messages contain names, phone numbers and
  sometimes emails. Phase 6 must strip contacts before sending and send no per-member profile (plan rule).
- **A-073 — Workspace and member IDs in source — Medium → Phase 3.4** (D-009). Move to Settings, keep only fictional
  IDs in seed data and tests.

---

## 1.6 UX (from the audit captures)

Captures: 5 screens × mobile / tablet / desktop × 2 themes, made by `tests/audit/screens.spec.js` into
`docs/audit-screens/` (git-ignored; regenerate with
`npx playwright test tests/audit/screens.spec.js --project=chromium`).

- **A-060 — The first screen does not answer "who needs attention?" — High → Phase 7.** The project breakdown fills the
  top of the dashboard; on mobile about a third of the page comes before the first member card
  (`mobile-*-01-dashboard-grid.png`).
- **A-061 — "0 active tasks" next to "IN PROGRESS 1" — Low, not confirmed → Phase 7.** Seen only in the mocked
  captures: the test seed for the project breakdown has no `totalTasks`, so the card computes 0. Re-check against real
  data in Phase 7; the project card and the member cards also use two different "done" rules (see A-010).
- **A-062 — Mobile page is ~6 500 px long — Medium → Phase 7.** Collapse the project breakdown, keep members first.
- **A-063 — Arabic task names** render right-to-left correctly. No action.

---

## 1.7 PWA

- Manifest, icons and the `autoUpdate` service worker work; a new version is applied on the next load.
- **A-052 — Updates can reload an open dashboard — Low → Phase 7.** Prefer a small "new version, reload" banner
  (`registerType: 'prompt'`).
- Offline: the app shell loads and shows the last stored data; once A-001 is fixed it also stops overwriting it.
- Fonts: see A-051.

---

## 1.8 Code health

- **A-040 — Dead offline write queue — High (read-only rule) → Phase 2.** `src/services/syncQueue.js` (260 lines)
  calls `clickup.startTimer`, `stopTimer` and `updateTask` (lines 87-99), which do not exist; nothing enqueues work,
  but `useClickUpSync.js` still processes the queue on reconnect. It is the only code path that describes writes to
  ClickUp. Remove it and its Dexie table usage.
- **A-041 — `taskCache.js` is mostly dead — Medium → Phase 2.** Only its extractor helpers are used
  (`calculations.js:7`, `MemberDetailModal.jsx:11`). Move them to `src/utils/clickupTask.js`, delete the cache class.
  `clickupSync.js` is a deprecated re-export of `./sync` still imported by `useClickUpSync.js:19`; switch the
  import and delete it. `taskCacheV2.js` is live (orchestrator, projects, member modal).
- **A-042 — Very large files — Low.** `MemberDetailModal.jsx` ~2 000 lines, `ListView.jsx` ~1 400,
  `SettingsModal.jsx` ~1 200, `orchestrator.js` ~1 000, `useClickUpSync.js` ~970. No refactor for its own sake
  (plan rule); split only where a phase already edits the file.
- **A-043 — Duplicate `minHeight` key — Low → Phase 2.** `src/components/auth/LoginScreen.jsx:43-44` (build warning;
  the second value wins, which is the intended `100dvh`).
- **A-044 — Mixed static/dynamic imports — Low.** `clickup.js` and `timeEntryCacheService.js` are imported both ways
  (build warning; prevents splitting).

---

## 1.8b Dependencies

`npm audit --omit=dev`: 0 vulnerabilities in what ships. Dev-only leftovers remain (D-005): a high in `basic-ftp`
(pulled in by a dev tool) and a moderate in `esbuild` (dev server only); both need breaking major upgrades. Major versions behind (recommend only,
no upgrade in v2 unless a fix needs it): React 18→19, Vite 5→8, Dexie 3→4, date-fns 2→4, lucide-react 0.294→1.x,
recharts 2→3, zustand 4→5, vitest 1→5, vite-plugin-pwa 0.17→2, tailwindcss 3→4.

---

## 1.9 Hosting decision

See `docs/v2/DECISIONS.md` D-010. Summary: **Cloudflare Workers** (free plan: 100 000 requests/day, cron triggers
included, encrypted secrets) for the backend, static app stays on GitHub Pages for now and can move to Cloudflare Pages
with the backend. Firebase Cloud Functions need the paid Blaze plan, which the plan's rules exclude.

---

## 1.10 Ranked fix list

Status after Phase 2: fixed with tests — A-001, A-030, A-040, A-011, A-017, A-018, A-002, A-041, A-043, plus the
baseline fixes found while fixing A-001 (a failed history fetch no longer replaces the stored baseline; the baseline
groups work by local day, not UTC day). The rest is scheduled in Phases 3, 5 and 7 as listed.

Status after Phase 3: fixed with tests — A-010 (status type + Settings mapping, also on project cards), A-012
(hours band 6–6.5 h, overtime against max × days), A-013 / A-014 / A-015 (leave, half day, zero working days),
A-016 (compliance minutes, clipped to the range), A-019 (team completion denominator), A-020 (truth checker loads
members, prints no key), A-073 (no member IDs in code; admin from the ClickUp role). Found and fixed in Phase 3:
A-075 below, the project picker that could never load folders (D-014), and the score detail modal that showed
40/20/30/10 whatever the Settings weights were.

Status after Phase 5: A-070 (key can live on the server, proxy mode, D-018), A-071 (CSP at build) fixed with tests;
A-031 eased by a 10 s shared answer on the server (full single poller deferred, D-018). Found and fixed: A-076 below.
A-032 is still open (Low): the 10 s shared answer also covers timer calls, but the backend does not poll timers less
often yet; it goes with the single poller.

- **A-076 — Settings kept a second copy of the ClickUp key in localStorage — High → fixed in Phase 5.** The ClickUp tab
  had its own key and Team ID fields saved with the settings, next to the sign-in copy in IndexedDB. Settings now use
  the signed-in session and delete an old copy when they load.

Status after Phase 4: new feature, no audit finding closed. Found and fixed while building it: the member badge
was missing on idle rows (an idle member can still own overdue work) and assignee initials were unreadable on the
True Black accent.

- **A-075 — Settings changes did not reach the dashboard until reload — High → fixed in Phase 3.** Each
  `useSettings()` call held its own copy, so the Settings modal, the sync hook and `App.jsx` disagreed. Now one
  shared store (`useSyncExternalStore`) with a `storage` listener for other tabs.

| # | Finding | Severity | Phase |
| --- | --- | --- | --- |
| 1 | A-001 failures shown as "No activity" | Critical | 2 |
| 2 | A-030 no throttling / 429 handling | High | 2 |
| 3 | A-040 dead write queue (read-only rule) | High | 2 |
| 4 | A-011 cross-midnight entries double counted | High | 2 |
| 5 | A-017 / A-018 score inputs differ, default weights NaN | Medium | 2 |
| 6 | A-002 reconnect does not sync | Medium | 2 |
| 7 | A-041 / A-043 dead cache, build warning | Medium/Low | 2 |
| 8 | A-010 done by status type + Settings mapping | High | 3 |
| 9 | A-013 / A-014 / A-015 leave and working-day targets | High/Medium | 3 |
| 10 | A-012 overwork on multi-day ranges, 6–6.5 h band | Medium | 3 |
| 11 | A-073 / A-020 IDs from Settings, truth checker by ID | Medium | 3 |
| 12 | A-070 / A-071 / A-031 key to backend, CSP, single poller | High | 5 |
| 13 | A-060 / A-061 / A-062 first screen and mobile layout | High/Low | 7 |
| 14 | A-050 / A-051 / A-052 code splitting, font precache, update banner | Medium/Low | 7 |
