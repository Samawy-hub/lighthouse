# Lighthouse v2 — Progress

Plan: [PLAN.md](PLAN.md) · Decisions: [DECISIONS.md](DECISIONS.md)

Branches: integration `v2` (from `main` @ `5765ff9`); one branch per phase named `v2-phase-N-<slug>` (D-001).

## Baseline (before any change, `main` @ `5765ff9`)

- Unit: 261/264 on a UTC machine (3 `dateRange` failures, F2), 264/264 with `TZ=Africa/Cairo`.
- Build: OK. Main chunk about 597 KB (Vite warns above 500 KB).
- E2E (`tests/e2e`): 5/6. The "Yesterday" test looked for a button that is now a `<select>` option.
- `npm audit`: lodash high (transitive) plus dev-only issues.

## Phase 0 — Safety & clean baseline (`v2-phase-0-safety`)

- [x] 0.1 Branch `v2` from `main`, phase branch, this file and `DECISIONS.md`
- [x] 0.2 Removed `claude_desktop_config_fixed.json` (no history rewrite); `.gitignore` covers secrets and local files
- [x] 0.3 `scripts/scan-secrets.mjs` + `npm run scan:secrets` (checked: catches a fake key, passes on the repo)
- [x] 0.4 Tests pinned to Africa/Cairo (Vitest setup file + `pool: 'forks'`, Playwright `timezoneId`); 264/264 on UTC, New York, Tokyo, Cairo
- [x] 0.5 `npm audit fix` (non-breaking). Production deps: 0 vulnerabilities. Dev-only leftovers logged in D-005
- [x] 0.6 Clutter: old plans to `docs/archive/`; removed debug specs, trace, scratch pages, duplicate fonts, local editor settings; untracked e2e storage state; icon generator moved under `scripts/`
- [x] 0.7 `CLAUDE.md` rewritten as a product guide (v2 rules, 40/20/30/10, 6h–6.5h band, no personal data); deploy workflow no longer injects an API key at build time
- [x] Extra (fixed while running the baseline): e2e Yesterday test uses the Quick Select dropdown; e2e global setup no longer calls live ClickUp unless `LIGHTHOUSE_E2E_PREWARM=1`
- [x] Extra (Islam, 2026-12-17): real team names replaced with fictional ones in tests, fixtures and comments; `README.md` added
- [x] Phase Gate (unit 264/264, build OK, e2e 6/6) + self-review + merge into `v2`

Phase 0 self-review:
- The only runtime code touched is a comment change in `defaults.js`, `authService.js`, `orchestrator.js`, `useAppStore.js`; behavior is unchanged.
- Real ClickUp user IDs (numbers, no names) were still in `defaults.js`, `authService.js` (admin ID) and test fixtures until Phase 3.4 (D-009, closed by D-015).
- Wider Playwright suites (`tests/visual`, `qa-*`, `verify-*`) are not in the gate. Grid and Leaves visual suites were run after the rename: 27/27.
- Build still warns that the main chunk is over 500 KB (Phase 1.4).

## Phase 1 — Full audit (`v2-phase-1-audit`)

- [x] 1.0 First trace: members flicker to "No activity" for 2–3 seconds, repeatedly (reported by Islam 2026-12-17)
- [x] 1.1 Data correctness
- [x] 1.2 Score formula analysis (`docs/SCORE_ANALYSIS.md`)
- [x] 1.3 Sync & API
- [x] 1.4 Performance
- [x] 1.5 Security & privacy
- [x] 1.6 UX/UI screens
- [x] 1.7 PWA
- [x] 1.8 Code health
- [x] 1.9 Hosting decision
- [x] 1.10 Ranked fix list; Gate; merge

Result: `docs/AUDIT_V2.md` (findings A-001 … A-074 and ranked list), `docs/SCORE_ANALYSIS.md`, hosting decision D-010.
Root cause of the flicker (A-001): ClickUp helpers swallow errors and return empty data, which the sync then saves
as "nobody worked". Most likely trigger: rate limiting with several open screens (A-030).

Phase 1 self-review:
- Only documentation and one capture spec (`tests/audit/screens.spec.js`, not in the gate) were added; no app code changed.
- No real names, hours, tasks or IDs from the live workspace were written; live checks were aggregate (counts, status types).
- Every finding names a file and a phase; Critical/High ones feed Phase 2 first.
- Screenshots stay out of git (`docs/audit-screens/` ignored).

Phase 1 gate (2026-12-17): unit 264/264 (TZ=Africa/Cairo), build OK, e2e 6/6, secret scan passed.

## Phase 2 — Fix confirmed bugs (`v2-phase-2-fixes`)

- [x] "No activity" flicker fixed with a test (A-001)
- [x] Critical/High/Medium findings, test first, one per commit (A-030, A-040, A-011, A-017, A-018, A-002, baseline)
- [x] F8 single task cache (A-041: helpers moved to `utils/clickupTask.js`, old cache and `clickupSync.js` removed)
- [x] Update `AUDIT_V2.md` status; Gate; merge

Phase 2 self-review:
- Each fix has a test that failed before the change, except A-002 (reconnect) and A-043 (duplicate style key): the hook
  has no test harness (no React Testing Library in the project), and A-043 has no behaviour to test. Both are one-line
  changes checked by build and e2e.
- No change to ClickUp access other than reading; a new test fails if a write method or write HTTP call is added.
- Failed requests now fail the whole poll on purpose. The cost: when one member's timer call fails, everyone keeps the
  previous poll's state for 30 s. That is better than showing a wrong state for one member.
- Data in IndexedDB keeps the old `syncQueue` table so existing installs open without a migration.
- Findings left for later phases are listed in `AUDIT_V2.md` 1.10.

Phase 2 gate (2026-12-17): unit 292/292 (TZ=Africa/Cairo), build OK, e2e 6/6, secret scan passed.

## Phase 3 — Numbers that match reality (`v2-phase-3-accuracy`)

- [x] 3.1 Hours band 6h–6.5h (settings, migration, transform, cards, list, modals, team totals)
- [x] 3.2 Tracked projects from Settings (lists or folders, display name, color, read-only picker, "Other")
- [x] 3.3 Score mode (classic default, v2, indicators) in one module for store, dashboard and sync
- [x] 3.4 Members from Settings (no IDs needed in code), admin from the ClickUp role, fictional test IDs
- [x] 3.5 Docs (CLAUDE.md formulas, D-011…D-016, audit status); Gate; merge

Phase 3 gate (2026-12-17): unit 395/395 (TZ=Africa/Cairo), build OK, e2e 9/9, secret scan passed.

Also fixed in Phase 3: A-010, A-012, A-013, A-014, A-015, A-016, A-019, A-020, A-073, A-075 (settings now shared
across the app), card work window from Settings, score detail modal weights.

Phase 3 self-review:
- `classic` gives the same scores as before for the same inputs (unit test compares with the original formula);
  nothing changes on screen until Islam switches the mode or adds projects.
- Every new ClickUp call (workspace hierarchy, truth checker members) is a GET.
- No real names, IDs, hours or tasks in code, tests or docs; real IDs in fixtures and archived notes replaced.
- Known limits: v2 has no "moved forward a status" credit yet (D-016); a fresh browser (new site address) shows every
  workspace member until members are picked (D-015); `App.jsx` and the cards were changed only where a number or
  label depended on the new rules.


## Phase 4 — At-risk tasks (`v2-phase-4-at-risk`)

- [x] `src/services/risk/atRisk.js` (rules) and `riskData.js` (fetch + cache) with tests
- [x] Settings → At-risk tab (every threshold, parked statuses, on/off)
- [x] "Needs attention" panel (top 5, full list with level, reason and member filters), card badge (also on idle
  rows), "At risk" filter and marks in the task list
- [x] Docs (CLAUDE.md, D-017, audit status); Gate; merge

Phase 4 gate (2026-12-17): unit 439/439 (TZ=Africa/Cairo), build OK, e2e 10/10, secret scan passed.

Phase 4 self-review:
- New ClickUp calls are GET only (open team tasks, bulk time in status, time entries); the read-only guard is unchanged.
- Checked against the live workspace with aggregate counts only (open assigned tasks, how many have due dates or
  estimates, status spread); no real names, tasks or IDs written. Due dates and estimates are rare there, so
  "stuck" and "assignee away" will carry most of the signal until the team fills due dates.
- Signals are explained in words on every row, so a wrong flag is easy to question; nothing is scored or ranked per
  member beyond counts.
- Known limits: more than 2,000 open tasks are cut (the list says so); time in status for at most 500 tasks.

## Phase 5 — Small backend & key safety (`v2-phase-5-backend`)

- [x] 5.1 ClickUp proxy (GET allow-list, own workspace only, short shared cache for A-031)
- [x] 5.2 Single-user auth (hashed token, constant-time compare, wrong-token limit, CORS)
- [x] 5.3 `VITE_API_MODE` direct/proxy through one transport; proxy sign-in with a token; Settings keep no key (A-076)
- [x] 5.4 Configurable `base` (`VITE_BASE`), generated 404 page, CSP at build (A-071), workflow reads repo variables
- [x] 5.5 `docs/DEPLOY.md` in Arabic
- [x] Docs (CLAUDE.md, D-018, audit status); Gate; merge

Phase 5 gate (2026-12-17): unit 455/455 (TZ=Africa/Cairo), server 19/19, build OK, e2e 11/11, secret scan passed.

Phase 5 self-review:
- Default stays direct: the live app behaves as before until Islam sets the repository variables; e2e runs in direct.
- Server tests send POST/PUT/PATCH/DELETE, other workspaces, unknown paths, wrong and missing tokens and other origins:
  none reach ClickUp. The browser token is never forwarded; ClickUp's rate-limit headers are passed back.
- Built page checked in a browser: no CSP violations on sign-in, Google Fonts load, deep-link redirect works.
- No key, token or workspace ID in the repo: test values are placeholders (`pk_YOUR_KEY`, fictional IDs).
- Not done: a server-side single poller (A-031, D-018); nothing deployed.

## Phase 7 — Design identity and full UX review (`v2-phase-7-design`, moved before Phase 6 at Islam's request)

- [ ] Design identity and brand page; two directions as dashboard mockups; Islam picks
- [ ] Screens at 375 / 768 / 1440 px, both themes, with findings
- [ ] User journey, navigation, status pill next to the name
- [ ] Weekly report: user journey, screen flow, design (Islam, 2026-12-17)
- [ ] Gaps: Ramadan hours, 2027 holidays, first run, accessibility, stale/error status, error reporting,
  real phone check, user guide and change log
- [ ] Phase 1.6 guardrails carried over: RTL for ClickUp text, 44 px touch targets, empty / loading / error states,
  A-050 / A-051 / A-052 / A-060 / A-061 / A-062 / A-044
- [ ] Apply the chosen direction; Gate; merge

## Phase 6 — AI analysis of team chat (`v2-phase-6-chat`)

- [ ] 6.0 `docs/CHAT_ANALYSIS_DECISION.md`
- [ ] Blockers and unanswered questions job + Team Pulse tab
- [ ] Gate; merge

## Phase 7 — UI/UX polish (`v2-phase-7-ux`)

Folded into `v2-phase-7-design` above (same findings, wider scope).

## Phase 8 — Final verification & handoff (`v2-phase-8-handoff`)

- [ ] One access token per person on the backend (Islam, manager), D-019
- [ ] Real-data check: the app's numbers for real days against ClickUp, read-only, results kept out of git
- [ ] Full checks on `v2`
- [ ] `docs/HANDOFF_AR.md`
- [ ] PR `v2 → main` (not merged)

## Session log

| Date (Cairo) | Session | Done | Next |
|---|---|---|---|
| 2026-12-17 | 1 | Repo moved to Samawy-hub; Phase 0 done and merged into `v2` | Phase 1 audit, starting with the No activity flicker |
| 2026-12-17 | 1 | Phase 1 audit written; flicker root cause found | Phase 2: flicker fix with a test first |
| 2026-12-17 | 1 | Phase 2 fixes merged (flicker, rate limits, read-only guard, midnight split, score inputs) | Phase 3: hours band, Settings-driven projects and members, score modes |
| 2026-12-17 | 1 | Phase 3 merged (hours band, projects and members from Settings, score modes) | Phase 4: at-risk tasks |
| 2026-12-17 | 1 | Phase 4 merged (at-risk rules, Needs attention panel, badge, filter, Settings tab) | Phase 5: small backend |
| 2026-12-17 | 1 | Phase 5 merged (Worker proxy, token sign-in, CSP, base path, DEPLOY.md); Islam asked for a full design, brand and journey review | Design identity and full UX review (Phase 7, moved before 6) |
