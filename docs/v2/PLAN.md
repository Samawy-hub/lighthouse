# Lighthouse v2 — Full Review & Improvement Plan

> **Executor:** Duet (autonomous, single overnight run).
> **Owner / decision-maker:** Islam (reviews everything at the end — he is NOT available during the run).
> **Repo:** github.com/Samawy-hub/lighthouse (public; moved from IslamOthman0/lighthouse on 2026-12-17)
> **Written:** 2026-12-17, based on a read-only inspection of commit `5765ff9` (2026-06-06).

> **Executor note (2026-12-17):** git cannot hold a branch named `v2` and branches named `v2/...` at the same time, so phase branches are named `v2-phase-N-<slug>` instead of `v2/phase-N-<slug>`. See `DECISIONS.md` D-001.
> Plan, progress and decisions live in `docs/v2/` (`PLAN.md`, `V2_PROGRESS.md`, `DECISIONS.md`) so the repo root holds only the app's own files (D-002).

---

## 0. How to run this plan (read first, every session)

1. Read this file fully, then `CLAUDE.md`, then `docs/v2/V2_PROGRESS.md` (create it in Phase 0 if missing).
2. Continue from the first unchecked task in `V2_PROGRESS.md`. Never redo a checked task.
3. **Nobody will answer questions during the run.** When a decision is needed:
   - Pick the **default** written in this plan (or the safest reversible option if none is written).
   - Log it in `DECISIONS.md` (decision, options, why, how to reverse).
   - Keep going. Never stop and wait.
4. **Order = priority.** Credit may run out at any time. Finish and push each phase completely before starting the next, so whatever is done is usable.
5. After every task: update `V2_PROGRESS.md`, commit, push.

### Branching (Islam chose: one branch per phase)
- Create integration branch `v2` from `main` once (Phase 0).
- Each phase: `v2-phase-N-<slug>` branched from the current `v2`.
- At phase end, if the **Phase Gate** (below) is green → merge the phase branch into `v2` (no squash) and push both.
- **Never push to `main`. Never merge into `main`.** Islam merges `v2` → `main` himself after review.

### Phase Gate (must pass before merging a phase into `v2`)
```
TZ=Africa/Cairo npm run test:unit      # all green, no skipped-without-reason
npm run build                           # clean build
TZ=Africa/Cairo npx playwright test tests/e2e   # core e2e green
```
Plus a **self-review**: re-read the full diff of the phase as if you were a strict reviewer; list in `V2_PROGRESS.md` (under the phase) anything risky or unfinished. If the gate fails and can't be fixed in reasonable effort → leave the branch unmerged, record why, move to the next phase only if it does not depend on this one.

### Hard rules — never do these
- Never rewrite git history, force-push, or change repo visibility.
- Never commit any real key/token. Only placeholders (`pk_YOUR_KEY`). Run the secret scan (Phase 0.3) before every push.
- Never deploy to production, create cloud accounts, or add paid services. Write deploy scripts + a guide instead.
- The app must stay **read-only** toward ClickUp: no create/update/delete calls, no chat messages, no comments.
- No large refactors "for cleanliness" (e.g. the 900+ inline styles stay unless a task below says otherwise).
- One logical change per commit. Commit style: `audit:`, `fix:`, `feat:`, `test:`, `chore:`, `docs:`.

### Facts the executor must respect (from Islam, Dec 2026)
- Only user: **Islam alone** (team does not see the dashboard).
- Team works **fully remote**. Member statuses (Working / Break / Offline / Leave) **stay as they are**.
- Daily hours: **minimum 6h, maximum 6.5h** (was a single 6.5h target).
- Work week Sunday–Thursday, timezone Africa/Cairo.
- New ClickUp lists/spaces exist since March (publishing services, covers, typesetting etc.) — the tool must be able to track them **from Settings**, not code.
- New features wanted: **at-risk tasks** and **AI analysis of team chat**.
- Keys must move to a **small backend**.

---

## Known findings from the pre-inspection (verify, don't trust blindly)

| # | Finding | Severity |
|---|---------|----------|
| F1 | `claude_desktop_config_fixed.json` contains a **real ClickUp API key**, committed to a public repo. Islam was told to revoke it. | CRITICAL |
| F2 | 3 unit tests in `src/services/__tests__/dateRange.test.js` fail when machine TZ ≠ Cairo → tests are timezone-dependent. | HIGH |
| F3 | ClickUp API key is stored in the browser and sent from the client (`authService.js`, settings). | HIGH |
| F4 | `npm audit`: 1 high (lodash, transitive). | MEDIUM |
| F5 | Real score weights in code are **Tracked 40 / Tasks Worked 20 / Tasks Done 30 / Compliance 10** (older docs say 30/30/30/10). Docs are stale. | MEDIUM |
| F6 | `DEFAULT_SETTINGS.team.membersToMonitor` hardcodes 8 ClickUp user IDs (incl. Islam). | LOW |
| F7 | Repo clutter: ~20 `tests/debug-*.spec.js`, `Trace-*.json.gz`, `theme-test.html`, `design.html`, `test-rate-limit-fix.js`, old plan files at root, `tests/results/storage-state.json` tracked. | LOW |
| F8 | Both `taskCache.js` and `taskCacheV2.js` exist — possible dead code. | LOW |
| F9 | Hosting today = GitHub Pages (`base: '/lighthouse/'`, `public/404.html`). | INFO |
| F10 | Dependencies far behind (React 18, Dexie 3, date-fns 2, Vite 5, lucide 0.294). | INFO |

---

## Phase 0 — Safety & clean baseline  (`v2-phase-0-safety`)

- **0.1** Create branch `v2` from `main`, then the phase branch. Create `V2_PROGRESS.md` (checklist of every task in this plan + a Session Log table) and `DECISIONS.md`.
- **0.2** Remove the leaked secret file `claude_desktop_config_fixed.json` (git rm). Do **not** rewrite history (Islam revokes the key). Add to `.gitignore`: `*config*fixed*.json`, `.env`, `.env.*` (keep `.env.example`), `tests/results/`, `*.json.gz`, `.dev.vars`.
- **0.3** Add a secret scan script `scripts/scan-secrets.mjs` that fails on `pk_[0-9]+_[A-Z0-9]{20,}`, Gemini/Google keys (`AIza[0-9A-Za-z_-]{35}`), and generic `api[_-]?key\s*[:=]\s*['"][^'"]{20,}`; ignore `node_modules`, `dist`, and fixtures with `pk_test_`. Add npm script `scan:secrets`. Run it now and before every push.
- **0.4** Make tests timezone-independent: set `process.env.TZ = 'Africa/Cairo'` in Vitest setup (or `test.env`) and Playwright `timezoneId: 'Africa/Cairo'`. Fix F2. Gate must be green with any machine TZ.
- **0.5** `npm audit fix` (non-breaking only). Re-run tests + build.
- **0.6** Clean clutter (F7): move old plans/guides (`LIGHTHOUSE_*_PLAN.md`, `RESUME_PROMPT.md`, `RATE_LIMIT_FIX_RESULTS.md`, `TESTING_*.md`, old `PROGRESS.md`) to `docs/archive/`. Delete `tests/debug-*.spec.js`, trace file, `test-rate-limit-fix.js`, `theme-test.html`, `setup-mcp.ps1` **only if** nothing imports/references them (grep first; log what was removed). Untrack `tests/results/storage-state.json`. Keep `design.html` and `dune_rise/` unless proven unused.
- **0.7** Update `CLAUDE.md`: replace the March "Fix Plan Rules" section with a short "v2 Rules" section pointing to this plan; correct score weights (F5) and the 6h–6.5h band.
- **Gate → merge into `v2`.**

## Phase 1 — Full audit, report only, no code changes  (`v2-phase-1-audit`)

Produce `docs/AUDIT_V2.md`. Every finding: ID, area, file:line, evidence, impact, severity (Critical/High/Medium/Low), proposed fix, phase that fixes it. Cover **all** of:

- **1.1 Data correctness** — trace tracked time, tasks worked, tasks done, compliance, breaks, status derivation, targets, leave deduction, multi-day ranges, holidays, Cairo DST. Compare against the 6h/6.5h band. Re-use `tests/scripts/truth-checker.js` logic: make it runnable by Islam locally later (document how).
- **1.2 Score formula analysis** — Islam asked the review to propose. Build `docs/SCORE_ANALYSIS.md` using **simulated** member-days (at least these scenarios: steady worker 6.2h/3 tasks/2 done; long hours few completions; many small tasks; one big task all day; off-hours worker; leave half-day; over 6.5h). Show score under current weights, explain distortions (e.g. Tasks Done = done/tasks rewards touching fewer tasks; tracked >6.5h earns nothing but also flags nothing). Propose **one** recommended formula + 1 alternative ("no single score — 4 separate indicators"). Default to implement in Phase 3: see 3.3.
- **1.3 Sync & API** — rate-limit headroom per cycle, polling interval, duplicate fetches, `taskCache` vs `taskCacheV2` (F8), abort/cancel on date change, error/offline handling, IndexedDB growth & pruning, cold-start cost.
- **1.4 Performance** — bundle size by chunk (`vite build --report` or rollup-plugin-visualizer as devDep), heavy re-renders in `App.jsx` / `useClickUpSync.js` (966 lines), memoization gaps, Recharts cost.
- **1.5 Security & privacy** — client-held key (F3), what is persisted in localStorage/IndexedDB, CSP, dependency risks, what personal data would be sent to an AI provider in Phase 6.
- **1.6 UX/UI** — every screen at 375 / 768 / 1440 px, both themes, RTL Arabic text, empty/loading/error states, information hierarchy ("what needs my attention now" should be findable in < 5 seconds). Use Playwright with mocked data; save screenshots to `docs/audit-screens/` (gitignored if > 5 MB total), refer to them by filename — don't paste images into context.
- **1.7 PWA** — install, update flow (`autoUpdate`), offline behavior, icons, manifest.
- **1.8 Code health** — dead code, duplicated logic, files > 500 lines, missing tests on critical paths, outdated deps (F10) with a **recommendation only** (no major upgrades in this run).
- **1.9 Hosting decision** — compare (a) Cloudflare Workers (+ static assets, Cron Triggers, Secrets, KV/D1), (b) Firebase (Hosting + Functions — check current pricing-plan requirements for scheduled functions and secrets), (c) GitHub Pages + separate backend. Criteria: free for one user, scheduled jobs, secret storage, simplicity, Islam already uses Cloudflare at work. **Default if nothing decisive: Cloudflare Workers for both frontend and backend.** Record in `DECISIONS.md`.
- **1.10** End `AUDIT_V2.md` with a ranked fix list feeding Phase 2. Gate (tests/build untouched) → merge.

## Phase 2 — Fix confirmed bugs  (`v2-phase-2-fixes`)

- For each Critical/High/Medium finding from 1.1/1.3/1.4/1.8 (not features): write a failing test first → fix → green. One bug per commit. Low ones only if trivial.
- Resolve F8 (keep one task cache; delete the dead one only after grep proves no imports).
- Update `AUDIT_V2.md` status column. Gate → merge.

## Phase 3 — Numbers that match reality  (`v2-phase-3-accuracy`)

- **3.1 Hours band.** Settings: `schedule.minDailyHours = 6`, `schedule.maxDailyHours = 6.5` (migrate old `dailyTargetHours` → max, keep backward compatible). Everywhere a target is shown or used (cards, progress rings, list, modal charts, team totals, leave-deducted targets): below min = under target (warning color), min–max = on target, above max = overtime (distinct color + label). Tests for every boundary (5.99, 6, 6.5, 6.51) and multi-day ranges with leave.
- **3.2 Tracked projects from Settings.** Project/category grouping must come from settings (`clickup.projectsToTrack` + editable display name + color), not hardcoded names. Add an "Add list/folder" picker in Settings that loads the workspace hierarchy (read-only API) so Islam can add publishing services, covers, typesetting, etc. Existing data must still show under the right group after migration.
- **3.3 Score formula.** Implement the Phase 1.2 recommendation **as a selectable mode** in Settings (`score.mode: 'classic' | 'v2' | 'indicators'`), default stays `classic` so nothing changes until Islam switches. Ranking, breakdown card, list and modal must all respect the mode. Tests for each mode.
- **3.4 Members from Settings.** Seed defaults may stay, but the members list must be fully editable in Settings (add/remove from workspace members); no ID needed in code for normal use (F6).
- **3.5 Docs.** Update `CLAUDE.md` formulas. Gate → merge.

## Phase 4 — At-risk tasks  (`v2-phase-4-at-risk`)

Rule-based (no AI). New module `src/services/risk/atRisk.js` (pure functions, fully unit-tested) + UI.
- **Signals** (each configurable in Settings, with defaults):
  - Overdue: due date passed and not closed.
  - Due soon & cold: due within **2 working days** and no time tracked on it in the last **1 working day**.
  - Over estimate: time spent > **100%** of time estimate (warning at **80%**).
  - Stuck: same status for more than **3 working days** (use time-in-status data if already fetched; otherwise `date_updated` as fallback and label it "approx.").
  - Idle assignee: open task assigned to a member who is on approved leave for the next N days.
- **Score:** High / Medium / Low with the reasons listed (never a bare number).
- **Data:** reuse already-fetched tasks; add at most the API calls needed, respect the rate-limit budget from 1.3; cache in IndexedDB.
- **UI:** an "Attention" panel at the top of the dashboard (top 5 + "show all"), a filter in the task list modal, and a small badge on member cards. Clicking a task opens it in ClickUp (new tab).
- Exclude statuses Islam treats as parked (read the existing excluded statuses: stopped/hold/help) — configurable.
- Gate → merge.

## Phase 5 — Small backend & key safety  (`v2-phase-5-backend`)

Platform = the Phase 1.9 decision (default Cloudflare Workers). Folder `server/` with its own `package.json`, tests, and `wrangler.toml` (or equivalent).
- **5.1 ClickUp proxy:** endpoints the frontend needs (allow-list only, GET only). ClickUp key lives in a backend secret. Rate-limit aware.
- **5.2 Auth (single user):** simplest safe option — a long random access token Islam sets once (stored hashed as a secret); frontend sends it in a header; constant-time compare; CORS locked to the app origin. Document an upgrade path to Cloudflare Access.
- **5.3 Frontend switch:** `VITE_API_MODE = 'direct' | 'proxy'`. Default **direct** so the current app keeps working until Islam deploys. In proxy mode the key field disappears from Settings and nothing secret is stored in the browser.
- **5.4 Hosting config:** if frontend moves too, make `base` configurable (`/` vs `/lighthouse/`) via env; keep GitHub Pages working.
- **5.5 `docs/DEPLOY.md`** in Arabic, step by step for Islam: create account, set secrets, deploy commands, set env, switch mode, verify, rollback. Do NOT deploy.
- Tests: backend unit tests (allow-list, auth, error mapping) + frontend tests for both modes. Gate → merge.

## Phase 6 — AI analysis of team chat  (`v2-phase-6-chat`)

**First a value check (task 6.0), then build only what passes.** Write `docs/CHAT_ANALYSIS_DECISION.md` answering for each candidate output: what decision would Islam make from it, how often, could ClickUp already show it, privacy risk, cost.

Recommended outcome (default unless 6.0 finds strong reasons otherwise):
| Output | Build? | Why |
|---|---|---|
| Recurring problems & blockers (team level) | **Yes** | Directly actionable; feeds 1:1s and process fixes |
| Unanswered questions waiting on Islam/others | **Yes** | Concrete, time-sensitive, easy to verify |
| Weekly team mood trend (team level, no names) | **Optional — build last, behind a flag** | Weak signal from chat; useful only as a trend |
| Per-member communication patterns / profiles | **No** | Low decision value, trust & privacy risk for a 7-person team, sends personal data about named people to an AI provider. Log as "rejected, Islam can reopen". |

Build (for the "Yes" items):
- Backend scheduled job (daily, after work hours Cairo) reads chosen ClickUp chat channels (read-only, channel list in Settings), threads messages + replies before sending, sends to **Gemini Flash-Lite** (key as backend secret; model name configurable), stores structured JSON results (KV/D1).
- Strip emails/phone numbers before sending; send display names only where needed for "who is waiting on whom".
- Prompt + JSON schema in `server/prompts/`, with a fixtures-based test (no live AI calls in tests).
- Frontend tab "نبض الفريق" (Team Pulse): blockers list (with links to source messages), unanswered questions (age, channel), optional mood trend chart. Works only in proxy mode; shows a clear "backend not set up" state otherwise.
- Backfill: optional one-time job over the last 4 weeks only (not 1.5 years) to respect free-tier limits.
- Gate → merge.

## Phase 7 scope added by Islam (2026-12-17) — runs before Phase 6, branch `v2-phase-7-design`

Islam asked for a full review, not only the three Phase 1.6 findings:
- **Design identity and brand:** one page with how the app should feel, color tokens with a meaning for each, type
  scale (Latin, Arabic, numbers), spacing and corners, shared parts (cards, buttons, lists, empty / loading / error),
  name, logo, app icon and tone of the app's wording. Two directions shown as dashboard mockups; Islam picks one.
- **Every screen at 375 / 768 / 1440 px in both themes:** sign-in, dashboard (grid and list), Needs attention, member
  detail, task list, Leaves & WFH, every Settings tab, at-risk list.
- **User journey:** from opening the app to a decision or an action; where it stalls.
- **Navigation:** header and mobile bottom bar; the status pill next to the user's name.
- **Gaps found in the notes:** Ramadan working hours, 2027 public holidays, first-run guidance at a new address,
  accessibility (contrast, sizes, keyboard), clear stale / error status, free error reporting after launch, weekly
  report or export, a check on a real phone, a short user guide and a change log.
- **Weekly report (Islam, 2026-12-17):** designed as a product feature, with a user journey, a screen flow and a
  finished design, shown next to the two directions.
- **Answers from Islam (2026-12-17):** interface in English (D-019); only Islam and his manager use the app for now, the
  team phase comes later (D-019); alerts only where ClickUp cannot help, researched in D-020 (default: none for now).

## Phase 7 — UI/UX polish  (`v2-phase-7-ux`)

Driven only by the Phase 1.6 findings, highest impact first. Scope guardrails:
- Information hierarchy: the first screen answers "who needs attention / what is at risk now" (Attention panel + statuses), details below.
- Consistent empty / loading / error states on every screen, including the new ones.
- Arabic task names: correct RTL rendering (`dir="auto"`) everywhere text from ClickUp appears.
- Mobile (375 px): no horizontal scroll, touch targets ≥ 44 px, modals usable.
- Do not migrate the inline-style system wholesale; new/changed components may use the existing CSS variables.
- Update/extend Playwright visual tests for changed screens. Gate → merge.

## Phase 8 — Final verification & handoff  (`v2-phase-8-handoff`)

- Full unit + e2e + build + secret scan on `v2`.
- `docs/HANDOFF_AR.md` **in Arabic** for Islam, short:
  1. What changed (per phase, 1–3 lines each).
  2. Decisions taken on his behalf (from `DECISIONS.md`) — each with "keep / change" so he can answer quickly.
  3. What he must do himself: revoke the leaked key (if not done), make repo private (optional), deploy backend per `DEPLOY.md`, switch score mode if he wants, add new lists in Settings.
  4. Anything unfinished or unmerged and why.
- Open a single PR `v2 → main` with the handoff summary as the description. **Do not merge it.**

---

## Session resume prompt (paste into Duet when a new session starts)

```
You are continuing the Lighthouse v2 plan.
1. Read docs/v2/PLAN.md (rules in section 0 are mandatory), CLAUDE.md, docs/v2/V2_PROGRESS.md, docs/v2/DECISIONS.md.
2. Tell me in one line: last completed task, next task, current branch.
3. Continue executing from the next unchecked task without waiting for my answers.
   Take the plan's defaults for any decision and log it in DECISIONS.md.
4. Never push to main. Run the Phase Gate before merging any phase into v2.
```
