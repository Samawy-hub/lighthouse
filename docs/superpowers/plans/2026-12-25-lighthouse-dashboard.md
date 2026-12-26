# Lighthouse dashboard: implementation plan

> **How this plan runs.** Each task marked *Executor* is sent to a delegated executor with this file, the spec and its own
> branch and worktree. The executor never commits: the manager reviews, runs the checks and commits. Tasks marked
> *Manager + owner* are never delegated. Steps use checkboxes for tracking.

**Goal:** Replace the old Lighthouse page with the approved dashboard, served with its small API from one Cloudflare Worker.

**Architecture:** The page reads named sources through the Worker, works out every number on the device with pure rule
functions, and keeps its last good data. The Worker guards the ClickUp key, makes three writes, and runs every 10 minutes
to record what ClickUp forgets and to run two standing rules plus the lead's reminder. The rule functions are shared by both.

**Tech stack:** React 18, Vite 5, plain CSS, Dexie, Vitest, Playwright; Cloudflare Worker (plain JS modules), D1,
`node --test` with `node:sqlite` standing in for D1. Node 22.13 or later.

**Spec:** `docs/superpowers/specs/2026-12-25-lighthouse-dashboard-design.md` ("the spec", § = its section). When this plan
and the spec differ, the spec wins, except for the points in "Corrections to the spec".

## Global constraints

- This repository is public. No real names, book titles, emails, workspace, list, field or user IDs in code, tests, docs,
  commits or logs. They live in Worker secrets. All test data is invented.
- The look and behaviour of prototype 15 are frozen. The brief of each screen task gives its path. Never copy the file,
  its photos or its path into the repo. Its CSS and markup may be ported.
- Interface in English. Messages to members in Egyptian Arabic, copied character for character from §6 Messages.
- Time zone `Africa/Cairo` by name. Never a fixed offset, never the device's own zone.
- Cloudflare free plan: 10 ms of processor time and 50 outgoing requests per run. ClickUp: 100 requests a minute; two open
  devices together stay under 60.
- Exactly three ClickUp writes: private message, leave status, new leave request. No other POST, PUT or DELETE to ClickUp.
- Text of a message is never stored on the server and never logged. The ClickUp key never leaves the Worker.
- `src/rules/` is pure: no imports from outside the folder, no browser or Node API except `Intl`, no reading of the clock
  (`now` is always a parameter). The Worker imports it by relative path.
- Text contrast 4.5:1, touch targets 44 px, full keyboard use, sizes 390, 820 and 1440, dark and light.
- Tests never call ClickUp or Cloudflare.
- The old site is built from `main`. Nothing in tasks 1 to 26 touches `main`.
- Before every push: `npm run test:unit`, `npm run test:server`, `npm run build`, `npm run scan:secrets`; from task 10 also
  `npm run test:e2e`.

## Branches

Integration branch `v3`, cut from `task/lighthouse-design` (which already contains `v2`). Each task: branch `task/lh-NN-<slug>`
from `v3`, merged back into `v3` after review.

## Corrections to the spec

Found while planning, by reading the code and the real lists (read only). None changes a decision the owner made.

1. **Titles never match as the spec describes.** Real services are named `Cover – The Quiet Port` (en dash) and their
   project `The Quiet Port — Author Name`. Some names carry hidden direction marks or a trailing space. Recent services do
   have the Project field, and its value holds the project's task ID. So: match by that ID first, then by Book Title on
   both sides, then by cleaned names (task 5).
2. **Service kinds are four, not two:** each services list is a kind, and its name is shown.
3. **Long lists are counted without reading them.** Pages hold 100 tasks, so finding the last page by halving needs about
   14 small requests instead of 56 full pages, and one parsed page (task 2).
4. **Reading every list every minute would pass the request limit** with two devices. Each list is read in full on opening
   and hourly. In between, one request a minute asks for everything changed since the last look (task 8). This rests on
   ClickUp marking a task as changed when only its Current Action changes; its documents do not say. Task 3 checks it.
5. **Approved leave is a "closed" status in ClickUp**, so every leave read must include closed tasks.
6. **Project tasks carry client emails, phones and prices.** The page keeps only the fields in `Task` below; the rest is
   dropped before anything is stored on the device.
7. **Two services** is written خدمتين, not ٢ خدمات, by the spec's own rule that code builds the words for numbers.
8. **An unexplained day is about the day before.** "If they started, nothing goes" holds for "nobody seen" only. For an
   unexplained day the check is whether hours or leave for **that** day have arrived. Being off today stops both.
9. **The old page is removed before the new screens, not after** (task 9). The old site is served from `main`, so nobody
   loses it, and executors do not work around dead code.
10. **No Cloudflare Access** (2026-12-25, D-27 and D-28). It asks for a payment method. The Worker signs in with Google
   instead; spec 5.1 has the design. Wherever a task below says Access, `access.js`, `verifyAccess`, `ACCESS_TEAM`,
   `ACCESS_AUD` or `/cdn-cgi/access/logout`, read `server/src/signin.js`, a session, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET` and `POST /api/logout`. Without a session the answer is 401 `signed_out`, not 403.

## Review focus

Inputs the spec does not mention that are most likely to bite, each with the behaviour to expect. The test sits in the task named.

1. A timer left running since yesterday: today counts only the part after Cairo midnight, and the card says
   "Started yesterday, 17:05" (tasks 4, 12 and 13).
2. A leave request with no assignee, no dates, or an end before its start: listed under requests with what is missing and a
   ClickUp link, no Approve, and it never counts in any number (tasks 6 and 17).
3. Settings open on the phone and the computer together: the second save does not wipe the first. The server answers 409
   and the page reloads settings and says so (task 18).
4. Someone joins or leaves the workspace: a new person is off and marked "New" in Settings; a removed one disappears
   without breaking a screen (tasks 11 and 18).
5. A new status added in ClickUp to a book list: it is read and shown by its own name, with no limit, not dropped (tasks 5 and 8).

## Shapes used everywhere

```
Day       'YYYY-MM-DD', a Cairo day
Entry     { id, user, start, end, task: {id, name, listName, status} | null }      ms; end is null while running
Task      { id, name, url, listKey, listKind, status, statusType, assignees: [userId], due: Day|null, priority, tags: [string],
            action: string|null, projectId: string|null, bookTitle: string|null, updatedAt }
Leave     { id, url, user: string|null, type: string|null, from: Day|null, to: Day|null,
            state: 'approved'|'waiting'|'rejected', filedAt, home: boolean, loggedHere: boolean, problem: null|'person'|'dates' }
Write     { id, kind: 'message'|'leave_answer'|'leave_log', user, taskId, rule: string|null, trial: boolean,
            state: 'pending'|'sent'|'failed'|'unknown', at }
User IDs  strings everywhere, also where ClickUp sends numbers
Minutes   worked and owed time is in whole minutes; only the screen formats it. `weekly` in Settings is typed in hours
Leave     new request and in review = waiting; approved = approved; rejected = rejected; any other status = waiting, shown by name
```

`Settings` (default values in `src/rules/settings.js`):

```js
{ hours: { weekly: 30, workDays: [0,1,2,3,4], from: 480, to: 1080 },
  ramadan: { on: false, from: '', to: '', weekly: 25 },
  live: { breakAfter: 5, finishedAfter: 60 },
  limits: { digitization: {'in progress':3, qc:2, help:1}, audiobooks: {'in progress':2,'pending review':2, qc:2},
            services: { /* by Current Action, the ten values in §6 Stuck */ } },
  holidays: [ {day, name} ],
  leave: { carryMax: 10, formUrl: '' },
  people: { [userId]: { show, nameAr: '', form: ''|'f'|'m', annual: 30, home: 2 } },
  hiddenLists: [],
  texts: { [key]: { f, m } },                    // only texts the lead changed
  rules: { on: false, seen: {on:false, at:630, mode:'auto'}, unexplained: {on:false, at:660, mode:'auto'},
           behind: {on:false, at:660, mode:'prepared', weekday:3, over:180}, stuck: {on:false, at:660, mode:'prepared'},
           reminder: {on:false, at:720} } }
```

Worker configuration, all secrets (`wrangler secret put`), because the repo is public:

| Secret | Holds |
|---|---|
| `CLICKUP_API_KEY` | the key |
| `CLICKUP_CONFIG` | JSON: `team`, `owner` (user ID), `people` (first monitored user IDs), `fields` (IDs of `action`, `project`, `bookTitle`, `leaveStart`, `leaveEnd`, `homeDate`, `leaveType`, `supervisor`), `lists: [{ key, id, name, kind: 'books'\|'services'\|'projects'\|'counts'\|'leave'\|'home', waiting: [statuses counted nightly] }]` |
| `ACCESS_TEAM`, `ACCESS_AUD`, `ALLOWED_EMAIL`, `APP_ORIGIN` | who may enter, and the page's own address |

## Files

| Path | Holds |
|---|---|
| `src/rules/` | `time`, `settings`, `hours`, `live`, `stuck`, `services`, `leave`, `messages`, `standing` + `__tests__/` |
| `src/data/` | `api` (calls the Worker), `device` (Dexie), `normalize` (ClickUp → shapes), `sources` (when to read what), `outbox` (undo and unsent) |
| `src/model/` | `team`, `books`, `leaves`: join data and rules into what a screen shows, no JSX |
| `src/ui/` | `App`, `Header`, `parts/`, `today/`, `week/`, `leaves/`, `settings/`, `person/` |
| `src/styles/app.css` | the prototype's CSS |
| `server/src/` | `index` (routes, cron), `access`, `guard`, `config`, `clickup`, `store`, `read`, `record`, `writes`, `rules` |
| `server/migrations/`, `server/test/d1.mjs` | the store, and its stand-in for tests |
| `tests/app/` | Playwright: `fake-api.js` (an invented team) and one spec per screen |

---

# Step 1. The recording run

### Task 1: One Worker behind Access — *Executor*

**Files:** create `server/src/{access,guard,config}.js`, `server/test/{access,guard}.test.mjs`; rewrite `server/src/index.js`,
`server/wrangler.toml`, `server/package.json`; delete `server/src/{allowList,auth,cache}.js`, `server/scripts/`,
`server/test/{allowList,auth,worker}.test.mjs`.

**Produces:**
- `verifyAccess(request, env, now, fetchKeys?) → Promise<{ok:true,email} | {ok:false,status:403}>`
- `guardWrite(request, env) → null | Response` (403 or 415)
- `readConfig(env) → config`, throws `NotSetUp`; helpers `listByKey(config,key)`, `listsOfKind(config,kind)`
- `json(status, body)` and `fail(code, extra?)`. Codes and statuses: `refused` 403, `bad_request` 400, `not_found` 404,
  `conflict` 409, `slow_down` 429 (+`retryAfter`), `key_refused` 502, `clickup_down` 502, `not_set_up` 500. Body
  `{ error: { code, ...extra } }`
- Routes `GET /api/health` → `{ok:true}` and `GET /api/login` → 302 to `/`. Everything under `/api/` passes `verifyAccess` first.

- [ ] **Step 1: Failing tests.** Sign tokens in the test with a key pair made by `crypto.subtle`; `fetchKeys` returns its public JWK.

| Test | Expect |
|---|---|
| no `Cf-Access-Jwt-Assertion` header | 403 |
| good token | `ok`, email in lower case |
| other email; wrong `aud`; wrong `iss`; expired by 1 s; `nbf` in the future; `alg: none`; changed payload | 403 each |
| unknown `kid` | keys fetched again once, then 403; a second unknown `kid` within a minute does not fetch |
| keys cannot be fetched | 403, never open |
| write with another `Origin`, no `Origin`, `Sec-Fetch-Site: cross-site`, or `text/plain` body | refused |
| write with `Origin` = `APP_ORIGIN`, `same-origin`, `application/json` | `null` |
| `alg` is anything but `RS256`; `exp` missing or not a number | 403 |
| any one of the four Access secrets missing | 500 `not_set_up`, not open |
| every `/api/` answer, errors too | `Cache-Control: no-store` |
| `GET /api/nothing` | 404 |

- [ ] **Step 2:** `npm run test:server` → fails: modules missing.
- [ ] **Step 3: Implement.** RS256 through `crypto.subtle`. Keys from `https://<ACCESS_TEAM>.cloudflareaccess.com/cdn-cgi/access/certs`,
  kept in memory for an hour. `iss` is `https://<ACCESS_TEAM>.cloudflareaccess.com`; `aud` may be a string or an array.
- [ ] **Step 4:** `wrangler.toml`: `name = "lighthouse"`, `workers_dev = true`, `preview_urls = false`, cron `*/10 * * * *`,
  D1 binding `DB`, `[observability] enabled = true`. Comments list the secrets by name only. Scripts use `wrangler@4`.
- [ ] **Step 5:** `npm run test:server` → all pass. `npm run scan:secrets` → passes.

### Task 2: Store and recording — *Executor*

**Files:** create `server/migrations/0001_start.sql`, `server/src/{store,clickup,record}.js`, `server/test/{d1.mjs,record.test.mjs,store.test.mjs}`,
`src/rules/time.js` with its tests; modify `server/src/index.js` (add `scheduled`).

**Tables:**

```sql
settings(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, version INTEGER NOT NULL)
action_history(task_id TEXT, list_key TEXT, action TEXT, first_seen INTEGER, exact INTEGER, PRIMARY KEY(task_id, first_seen))
counts(list_key TEXT, status TEXT, count INTEGER, day TEXT, PRIMARY KEY(list_key, status))
jobs(name TEXT PRIMARY KEY, last_ok INTEGER, last_error TEXT)
dismissed_days(user_id TEXT, day TEXT, PRIMARY KEY(user_id, day))
skips(user_id TEXT, day TEXT, rule TEXT, PRIMARY KEY(user_id, day, rule))      -- rule '' = every rule
rule_trials(rule TEXT PRIMARY KEY, day TEXT)
writes(id TEXT PRIMARY KEY, kind TEXT, user_id TEXT, task_id TEXT, rule TEXT, trial INTEGER DEFAULT 0, state TEXT, error TEXT, day TEXT, created_at INTEGER, done_at INTEGER)
leave_locks(user_id TEXT, day TEXT, write_id TEXT, created_at INTEGER, PRIMARY KEY(user_id, day))
```

**Produces:**
- `time.js`: `cairoDay(ms) → Day`, `cairoMinutes(ms) → 0..1439`, `dayStart(day) → ms` (first instant of that Cairo day),
  `addDays(day,n)`, `weekday(day) → 0..6` (0 = Sunday), `weekStart(day)`, `eachDay(from,to) → Day[]`,
  `splitByDay(startMs,endMs) → [{day, minutes}]`
- `clickup.js`: `clickup(env, method, path, {query, body}?) → Promise<Response>`, `ClickUpError {code}` using task 1's codes
- `record.js`: `pickJob(now, state) → {job:'count',list,status} | {job:'actions',list}`, `recordActions(env, now, list)`,
  `countStatus(env, now, list, status)`, `runScheduled(env, now)`
- `store.js`: `latestActions(db) → [{task_id, list_key, action, first_seen, exact}]`

- [ ] **Step 1: Failing tests for `time.js`.**

```js
expect(cairoDay(Date.parse('2026-12-19T22:00Z'))).toBe('2026-12-20');
expect(dayStart('2027-04-30')).toBe(Date.parse('2027-04-29T22:00Z'));  // the hour 00:00 to 01:00 does not exist
expect(dayStart('2027-10-29')).toBe(Date.parse('2027-10-28T22:00Z'));  // the Thursday before has 25 hours
expect(splitByDay(dayStart('2027-10-28'), dayStart('2027-10-29'))).toEqual([{ day: '2027-10-28', minutes: 1500 }]);
expect(splitByDay(Date.parse('2026-12-20T21:30Z'), Date.parse('2026-12-20T23:00Z')))
  .toEqual([{ day: '2026-12-20', minutes: 30 }, { day: '2026-12-21', minutes: 60 }]);
expect(weekStart('2026-12-25')).toBe('2026-12-20');
expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
```

- [ ] **Step 2: Failing tests for recording**, with `d1.mjs` (an adapter over `node:sqlite` offering `prepare().bind()`,
  `run/all/first`, `batch`) and a stubbed `fetch`.

| Test | Expect |
|---|---|
| first read of a list | one row per open service, `exact = 0` |
| same actions an hour later | no new rows |
| action changed, last good read under 3 h ago | new row, `exact = 1` |
| action changed after 5 h without a good read | new row, `exact = 0` |
| a new service in a list read before | `exact = 1` |
| action emptied | new row with `action = ''` |
| service no longer among the open ones | new row with `action = NULL` |
| page 2 fails | nothing written for that list, `last_error` set, `last_ok` unchanged |
| count: 0, 1, 99, 100, 101 and 5,581 tasks | exact number; 5,581 takes at most 15 requests |
| count: `{"tasks":[]…`, `{ "tasks": [ ]…`, `{"last_page":true,"tasks":[]}` | an empty page |
| count: an error body, or no `tasks` in the answer | throws, old count kept |
| `pickJob` at 01:10 Cairo with counts from yesterday | a count job |
| `pickJob` at 11:20 | the services list with the oldest `last_ok` |
| `pickJob` at 01:10 with all counts done today | an actions job |
| the ClickUp key in any thrown error or log line | never present |

- [ ] **Step 3: Run both suites** → fail: modules missing.
- [ ] **Step 4: Implement.** Count: ask `/list/{id}/task` with one status, `include_closed=true`, `subtasks=false`. Try pages
  0, 1, 2, 4, 8… until an empty one, then halve between the last full and the first empty page. For these tries read only
  the answer until the first character after `"tasks": [` is known, then cancel the rest; parse only the last page. Counts run 01:00 to 05:00 Cairo, one status
  per run. Actions: all pages of one list with `include_closed=false`, dropping `final` and `delivered`. The action is the
  option's **name**: the value may be an option ID or its position in `type_config.options`. Reuse one `Intl.DateTimeFormat`.
- [ ] **Step 5:** `npm run test:unit && npm run test:server` → pass.

### Task 3: Trial address and measurements — *Manager + owner*

The first job for the owner. Everything they type goes to Cloudflare or ClickUp, never into a file or this chat.

- [ ] **Step 1:** *Executor* writes `server/scripts/probe.mjs` and rewrites `docs/DEPLOY.md` (Arabic, for the owner) for the
  steps below. The probe asks for the key at a hidden prompt, keeps it in memory only, and prints statuses, counts and
  yes/no answers, never names or the key. The manager reads it in full before the owner runs it.
- [ ] **Step 2: Owner:** free Cloudflare account, `npx wrangler@4 login`, create the D1 database, apply the migration, set the
  secrets from the private sheet the manager prepares outside the repo, deploy, create the Access application for the
  address (only their email, one-time code, session of one month, our name, logo, colours and text), set `ACCESS_AUD`.
- [ ] **Step 3: Check the lock.** A private window asks for the email. `curl` without a session on `/api/health` does not
  answer `ok`. Another email gets no code.
- [ ] **Step 4: Answer §13** and write the results, without IDs, in `docs/v3/MEASUREMENTS.md`:

| § 13 | How | If it fails |
|---|---|---|
| 1. The run fits 10 ms | Workers Logs, processor time and outcome of each run over one full day, every list and one long count | one page per run, with the page kept in `jobs` |
| 2. Chat routes | probe: list chat channels, then a message to the owner's own chat (no user IDs = own chat) | copy the text and open the chat |
| 3. Creating leave | probe, owner watching: a request for the owner with status, assignee, both dates, type and supervisor, then set to rejected | supervisor by a second call |
| 4. Limits | probe: `x-ratelimit-limit`; whether running timers come for several people in one request | one request per person, as planned |
| 5. Ended session | open `/api/health`, end the session, then `fetch('/api/health',{redirect:'manual'})` in that tab's console | expected `opaqueredirect`; otherwise note what comes |
| 6. Own-key message | does the owner's phone notify them after the message in 2 | the reminder shows on Today only |
| 7. Server rules | probe: how long the five requests per person take for the whole team; processor time again after task 23 | one person per run |
| New: a changed Current Action | probe, owner changes one service's action and puts it back: does `date_updated_gt` return it? | the page reads the four services lists every minute, still under 60 requests for two devices |
| New: overlap search | probe: leave list by assignee and both date fields, closed included | read that person's requests of this year and check in code |

- [ ] **Step 5:** After 24 hours: `jobs` shows every services list read within the last 2 hours, `counts` matches ClickUp's own
  numbers, and no run ended with `exceededCpu`.

The two new checks are the riskiest guesses in this plan, so they are answered here, before any page is built.

**Gate:** if 1 fails even with one page per run, stop and return to the owner before task 8.

---

# Step 2. Rules

All four tasks are pure functions with tests first: write the listed tests, see them fail (`npm run test:unit`), implement,
see them pass. Test days: 2026-12-20 is a Sunday, 2026-12-25 a Friday.

### Task 4: Hours and settings — *Executor*

**Files:** create `src/rules/{settings,hours}.js` and tests.

**Produces:**
- `DEFAULT_SETTINGS`; `withDefaults(saved) → Settings` (deep merge, unknown keys dropped);
  `validateSettings(input) → {ok:true, value} | {ok:false, errors:[{path, reason}]}`
- `isWorkDay(day, s)` (a listed holiday is not one), `dayShare(day, s) → minutes`,
  `weekTarget(week, leaveDays:Set<Day>, s) → minutes`
- `minutesByDay(entries, now) → {[user]: {[Day]: minutes}}` (a running entry ends at `now`)
- `behind({today, done:{[Day]:minutes}, leaveDays:Set<Day>}, s) → minutes`, 0 when under 60

- [ ] **Tests:**

| Case | Expect |
|---|---|
| normal week | target 1800, share 360 |
| Thursday 2027-01-07 is a holiday | target 1440, share still 360 |
| Ramadan from Tuesday 2027-02-09, 25 h | week target 720 + 900 = 1620 |
| Sun to Wed 1200 done, today Thursday 0 | behind 240 |
| the same with 600 done today | behind 0 |
| 300 a day Sun to Tue, today Wednesday, 0 today | behind 180 |
| shortfall of 60, and of 59 | 60, and 0 |
| approved leave Monday, nothing done Monday, rest on share | behind 0 |
| on leave today with a shortfall of 5 h | 0 |
| Friday, week total 1500, then 200 done on Friday | 300, then 100 |
| Sunday, nothing done | 0 |
| a day at home | changes nothing |
| running since yesterday 17:05, now 09:00 | yesterday 415, today 540 |
| settings: weekly 0 or 200, `to` before `from`, no working days, limit 0, unknown form letter, holiday `2026-02-30`, form link not starting `https://forms.clickup.com/`, rule time 09:59 or 15:01, text over 2,000 | an error each, naming the path |

### Task 5: Live state, stuck books, services — *Executor*

**Files:** create `src/rules/{live,stuck,services}.js` and tests.

**Produces:**
- `liveState({now, entries, onLeave}, s) → {state:'leave'|'working'|'break'|'finished'|'none'|'off', alsoTimer:boolean, red:boolean, firstAt:ms|null, lastAt:ms|null}`;
  `entries` = one person's entries that touch today
- `openStatuses(listStatuses:[{status,type}], waiting:[string]) → [string]`: every status that is neither `closed`, nor in
  `waiting`, nor of type `done`, nor named `final`, `delivered` or `complete`; `qc` and `author review` always stay
- `stuckInfo(task, {since:ms|null, today}, s) → null | {why:'due'|'step', stuckSince:Day, days, limit}`; `sortStuck(list)`
- `serviceStage(task) → 'finished'|'notStarted'|'hold'|'work'|'send'|'client'|'reply'|'none'`
- `cleanTitle(text) → string`, `findProject(service, projects) → Task|null`

- [ ] **Tests, live:** timer running → working; stopped 4:59 ago → working; exactly 5:00 → break; 59:59 → break; exactly
  60:00 → finished; no timer at `from`+59 → none, not red; at `from`+60 → none, red; no timer on Friday or a holiday → off;
  approved leave with a running timer → leave, `alsoTimer`; on break on a Friday → break.
- [ ] **Tests, stuck** (`stuckSince`): arrived Thursday 12-17, limit 1 → 12-20; arrived Friday 12-18, limit 1 → 12-21; Sunday
  12-13, limit 3 → 12-16; a holiday inside the count is skipped; due today → today, `due`; due yesterday and over its limit
  since Sunday → Sunday, `step` (the earlier day decides both `stuckSince` and `why`; on the same day `due` wins); overdue on `hold`, `backlog`, `blocked` or with action On Hold → null; overdue
  `in production` → `due`; `in production` for 60 days, no due date → null; a status with no limit → null unless due; `since`
  unknown → judged by due date only; a service uses the limit of its action, and with no action has none. `days` counts
  working days after the arrival day, and a book that arrives on a day off arrives on the next working day. Limits are found by
  `listKind`: services use `limits.services`, books use `limits[listKey]`. Order: `stuckSince` newest first, then earlier due, then title.
- [ ] **Tests, services:** every action in §6 → its stage; `final` with Ready for Client → finished; `blocked` with Working on
  it → notStarted; `hold` with Awaiting Client → hold; action On Hold with `in progress` → hold; no action with `qc` → work;
  no action with `author review` → none; action "Printing" → none, name kept.
- [ ] **Tests, projects** (invented names in the real shapes):

```js
expect(cleanTitle('\u200fCover \u2013 The Quiet Port ')).toBe('The Quiet Port');
expect(cleanTitle('Cover: The Quiet Port')).toBe('The Quiet Port');
expect(cleanTitle('Notes - from the Delta')).toBe('Notes - from the Delta');   // a plain hyphen belongs to the title
```

  `findProject`: by `projectId` even when names differ; by equal Book Title; `Typesetting – The Quiet Port` finds
  `The Quiet Port — Adam Zaki` and `The Quiet Port – Adam Zaki`; two projects with one title → null; none → null.
- [ ] **Implement `cleanTitle`:** remove `U+200E U+200F U+202A–U+202E U+2066–U+2069 U+FEFF`, collapse spaces, trim, drop a leading
  `Cover|Typesetting|Editorial|Proofreading` followed by `:`, ` – `, ` — ` or ` - `. For a project also drop what follows the
  **last** ` — ` or ` – `, but only when the whole name did not match.

### Task 6: Leave — *Executor*

**Files:** create `src/rules/leave.js` and tests.

**Produces:**
- `leaveDaysOf(user, leaves, s) → Map<Day, type>`: approved, not home, working days only; Sick wins a shared day
- `workDaysIn(leave, s) → number`; `overlapping(leave, leaves) → Leave[]` (same person, waiting or approved, not home)
- `balance(user, leaves, today, s) → {annual:{total,used,left}, sick:{used}, home:{total,used}, loses}`; `used`
  counts leave of every type, `sick.used` is the part of it that is Sick; it covers the whole calendar year of `today`, booked days included; home covers the month
- `balanceAfter(leave, leaves, today, s) → {left}`
- `unexplained({users, today, done, leaves, dismissed}, s) → [{user, day}]`, newest first
- `dueWhileAway(leave, tasks) → Task[]`; `othersOff(leave, leaves) → [{user, days}]`

- [ ] **Tests:**

| Case | Expect |
|---|---|
| 2026-12-29 to 2027-01-04 | 3 days in 2026, 2 in 2027 |
| Thursday to Sunday | 2 days |
| two requests on one day, one of them Sick | one day, Sick |
| waiting or rejected | uses no balance |
| Family Affairs, Other, Without Cause, an unknown type | annual, from the same number as Sick |
| 30 days a year, 3 used, carry 10 | left 27, loses 17 |
| 30 days, 25 used | left 5, loses 0 |
| more used than allowed | `left` negative, shown as it is |
| a request with a `problem` | counted nowhere |
| unexplained: past working day with 0 minutes, no leave, no holiday | listed |
| the same day with a waiting request, or dismissed, or 1 minute, or today, or before the start of last week | not listed |
| hours of that day not loaded (`done[user]` missing) | not listed |
| a day at home with 0 hours | listed |

### Task 7: Messages — *Executor*

**Files:** create `src/rules/messages.js` and tests.

**Produces:** `DEFAULT_TEXTS` (`seenA, seenB, unexplained, behind, stuck, check, sickLogged, leaveLogged, declined`, each
`{f, m}`, and `reminder`), `arabicCount(n, noun)`, `arabicDate(day)`, `arabicRange(from,to)`,
`messageFor(key, person:{nameAr, form}, values, now, s) → {text, complete:boolean}`, `seenVariant(lastKey) → 'seenA'|'seenB'` (the one not used last time for that person).

- [ ] **Step 1: Failing tests.** Every key in both forms gives exactly the text in §6 for the spec's own values
  (`/` = line break). Placeholders: `{greeting} {name} {day} {hours} {book} {days} {step} {dates} {reason} {form}`, and `{when}` in the two
  "leave logged" texts: النهاردة for today, else `arabicRange`. And:

```js
expect([1, 2, 3, 10, 11].map((n) => arabicCount(n, 'day'))).toEqual(['يوم', 'يومين', '٣ أيام', '١٠ أيام', '١١ يوم']);
expect([1, 2, 4, 11].map((n) => arabicCount(n, 'hour'))).toEqual(['ساعة', 'ساعتين', '٤ ساعات', '١١ ساعة']);
expect(arabicRange('2026-12-29', '2026-12-31')).toBe('من ٢٩ لـ ٣١ ديسمبر');
expect(arabicRange('2026-12-29', '2027-01-04')).toBe('من ٢٩ ديسمبر لـ ٤ يناير');
expect(arabicRange('2026-12-29', '2026-12-29')).toBe('يوم ٢٩ ديسمبر');
```

| Case | Expect |
|---|---|
| 11:59 Cairo, 12:00 Cairo | صباح الفل, مساء الفل |
| 4 h 50 behind | ٤ ساعات (rounded down) |
| form link empty | gone: everything from the last line break or `،` before `{form}` to the end of that line. `seenB` keeps "لو فيه حاجة قوليلي" |
| sick leave logged for 12-29 to 12-31 | سجلتلك إجازة من ٢٩ لـ ٣١ ديسمبر |
| no Arabic name, or no form | `complete: false`, text with the gap left for the lead |
| a book title with `{name}` or `$&` in it | appears as typed |
| stuck by due date today, yesterday, 12-16 | ميعاده النهاردة, ميعاده كان امبارح, ميعاده كان ١٦ ديسمبر |
| several stuck books of one person | one greeting, one line per book, one closing question |
| the lead's own text in Settings | used instead of the default, for that form only |
| reminder with 0 requests, or 0 services | that line is left out; both 0 → no text |
| reminder 1, 2, 3, 11 | طلب إجازة, طلبين إجازة, ٣ طلبات إجازة, ١١ طلب إجازة; the same way for خدمة، خدمتين، خدمات، خدمة |
| last time `seenA`, `seenB`, never | `seenB`, `seenA`, `seenA` |

- [ ] **Step 2:** Fail, implement, pass. The Arabic in the tests is typed out, never built by the code under test.

---

# Step 3. Reading: Today and the person panel

### Task 8: Named reads — *Executor*

**Files:** create `server/src/read.js`, `server/test/read.test.mjs`; modify `server/src/{index,store}.js`.

**Produces:** `GET /api/read/:source`, answers passed through as they come, and `GET /api/store`.

| Source and parameters | ClickUp request |
|---|---|
| `members` | the workspace |
| `timer?user` | that person's running timer |
| `entries?from&to&users` | time entries from `dayStart(from)` − 1 day (for entries crossing midnight) to the end of `to`; at most 16 days, 50 users |
| `list?key` | the list, for its statuses and colours |
| `tasks?key&page&status…` | one page of a list; `include_closed=true` for leave and home, `subtasks=false` |
| `changes?since&page` | workspace tasks of all configured lists with `date_updated_gt`, closed included; `since` at most 2 h back |
| `since?ids` | time in status, 1 to 100 task IDs. One ID uses the single-task route, wrapped as `{id: answer}` |

`/api/store` → `{ now, settings, version, config: {team, owner, people, fields, lists: [{key, id, name, kind, waiting}]}, actions, counts, jobs, dismissed, skips (today's), trials, writes (last 14 days), loggedLeaveIds (all, however old) }`.

Encoding: `from`, `to` are Days; `since` is ms; `users`, `ids` are joined by commas; `status` is repeated. User IDs match
`^[0-9]{1,20}$`, task IDs `^[A-Za-z0-9_-]{1,40}$`. ClickUp addresses are built with `URLSearchParams` only. Time in status repeats
`task_ids=`. `changes` always sends every configured `list_ids[]` and `subtasks=false`.

- [ ] **Step 1: Failing tests:** each source builds exactly the expected address; unknown source → 404; unknown key, a key of
  another kind, page −1, 17 days, 101 IDs, an ID with `/` → 400 and no ClickUp request; ClickUp 401 → `key_refused`; 429 →
  `slow_down` with seconds from `retry-after` or `x-ratelimit-reset`; 500, a network error and no answer in 15 s →
  `clickup_down`; the key never appears in an answer; `/api/store` on an empty store returns the defaults.
- [ ] **Step 2:** Fail, implement, pass: `npm run test:server`.

### Task 9: Clear the old page — *Executor*

**Files:** delete everything in `src/` except `rules/`, `utils/{timeFormat,typography}.js` with their tests, and
`test/setupTimezone.js`; delete `tests/` (all specs belong to the old page), `tailwind.config.js`, `postcss.config.js`,
`public/{spa-redirect.js,fonts}`, `.env.example`. Create a `src/main.jsx` that shows the name only. Rewrite `CLAUDE.md`,
`README.md`; modify `package.json`, `index.html`, `src/utils/typography.js` and its test.

- [ ] **Step 1:** `package.json`: keep `react`, `react-dom`, `dexie`; add `@fontsource/figtree` and
  `@fontsource/ibm-plex-sans-arabic` (weights 400 to 700); remove every other runtime dependency, Tailwind, PostCSS,
  Autoprefixer, Puppeteer and Locator.
- [ ] **Step 2:** `typography.js` names the two new fonts only; its tests are changed first and fail.
- [ ] **Step 3:** `CLAUDE.md` describes the new product only: the rules in "Global constraints", the file map, "exactly three
  writes" in place of "read-only".
- [ ] **Step 4:** Unit and server tests, build and secret scan pass, and
  `grep -rE "tailwind|zustand|radix|recharts|JetBrains|Inter'" src package.json index.html` finds nothing.

### Task 10: The new shell — *Executor*

**Files:** create `src/ui/{App,Header}.jsx`, `src/styles/app.css`, `tests/app/{fake-api.js,shell.spec.js}`. Rewrite `vite.config.js`,
`config/build.js` and its test (moved to `config/build.test.js`), `playwright.config.js`; modify `server/wrangler.toml`.

- [ ] **Step 1: Failing Playwright tests:** the header shows Lighthouse, Today, Week, Leaves and Settings; the page opens dark;
  Light is kept after a reload; at 390 the tabs sit at the bottom; no sideways scroll at 390, 820, 1440; the page makes no
  request outside its own address except pictures.
- [ ] **Step 2: Implement** from the prototype's `header`, `#gear`, theme buttons and CSS. The preview bar (`#pbar`) and sign-in
  screen are not ported. Screens are addresses: `/`, `/week`, `/leaves`, `/settings`. Until their tasks come, screens show their title.
- [ ] **Step 3: Build.** Base is `/`. Policy: `default-src 'self'`, `connect-src 'self'`, `font-src 'self'`,
  `img-src 'self' data: https:`, `style-src 'self' 'unsafe-inline'`, no other origin. Service worker:
  `navigateFallbackDenylist: [/^\/api/, /^\/cdn-cgi/]`, so signing in again always reaches Cloudflare. `wrangler.toml`:
  `[assets] directory = "../dist"`, `not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`.
- [ ] **Step 4:** All checks pass.

### Task 11: Data on the device — *Executor*

**Files:** create `src/data/{api,device,normalize,sources}.js` and tests; `src/ui/useData.js`.

**Produces:**
- `api.read(source, params) → Promise<json>`, `api.store()`, `api.send(route, body)`; errors `ApiError {code, retryAfter}` with
  the server's codes plus `offline` (no answer) and `signed_out` (`redirect:'manual'` gave `opaqueredirect`)
- `normalize.js`: `toEntry`, `toTask(raw, listKey, fields)`, `toLeave(raw, {fields, home, loggedHere})`, `toMember → {id, name, first, photo}`
- `device.js`: `saveSource(name, data, at)`, `loadAll()`, `wipe()`; database `lighthouse-3`
- `useData() → { data: { members, running, entries, tasks, leaves, since, store, lists }, status: {[source]: {at, state:'loading'|'ok'|'failed', code}}, signedOut, retry() }`
- Source names: `timers`, `today`, `older`, `books`, `services`, `projects`, `leave`, `home`, `members`, `store`

- [ ] **Step 1: Failing tests** (fake clock, stubbed `fetch`):

| Case | Expect |
|---|---|
| reading times | timers and today every 30 s; changes and store every 60 s; older, full lists and members hourly |
| 10 minutes, 8 people, normal data | at most 25 ClickUp requests a minute after the first minute |
| tab hidden | no request; shown again → reads at once |
| `slow_down` with 40 s | nothing for 40 s, data keeps its age |
| `changes` brings a book now `complete` | it leaves the open books |
| `changes` brings a leave request now approved | replaces the waiting one |
| `changes` returns 100 tasks | the next page is read too |
| page 3 of leave fails | `leave` is failed, the last good data stays, others go on |
| time in status | asked only for new tasks and tasks whose status changed, 100 at a time |
| leave type stored as a position or as an option ID | the option's name both ways |
| leave with no assignee, no start, or end before start | `problem` set |
| a leave request with two assignees | one `Leave` for each |
| raw project with an email, phone and price | none of them in the saved data |
| a member in settings who left the workspace | absent from `members`, nothing throws |
| reload | last data shows at once with its time, then new data |
| `wipe()` | database gone, `localStorage` empty |

- [ ] **Step 2:** Fail, implement, pass. `changes` asks from 5 minutes before the last good look, because ClickUp's search runs
  slightly late; same task twice → the newer `updatedAt` wins. Ignore entries with a negative duration in `today`: the
  timer source has them.

### Task 12: What Today shows — *Executor*

**Files:** create `src/model/{team,books}.js` with tests. No screens.

**Produces:**
- `teamModel(data, settings, now) → [{ id, name, first, photo, state, alsoTimer, red, firstAt, lastAt, minutesToday, share, week:{done, target, behind, days:[{day, minutes, leave}]}, task, hand:{[status]:n}, timeline:[{from,to,task}] }]`
- `booksModel(data, settings, now) → { stuck:[...], stuckToday, projects:[{list, open, byStatus, waiting:[{status,count,day}]}], services:{work,send,client,reply,none}, needUs }`;
  each part is `null` when its source never loaded
- `first` is the first name, or the full name when two monitored people share it

- [ ] **Failing tests, then build:** a hidden person is nowhere among the people; a stuck book of theirs shows "Assigned to someone
  not shown"; counts from a failed source are `null`, never 0; two people called Nour show full names; a timer since yesterday
  gives `firstAt` before today's start; a timer on a task outside every list keeps its name; a waiting time from a non-exact row is
  marked "at least"; a book with two assignees appears once in the stuck list, naming both.

### Task 13: Today, the blue panel and the people — *Executor*

**Files:** create `src/ui/today/{Today,Hero,People,Card,Feed}.jsx`, `src/ui/parts/*`, `tests/app/today.spec.js`.

- [ ] **Failing tests, then build:** port the prototype's `shot.cjs` and `shot-clock.cjs` (paths in the brief) to `tests/app/`, against
  `fake-api.js`. Add: "Started yesterday, 17:05"; shapes in place of content on the first load. Covers the five counters, cards, chart,
  last-hour feed, search and filters, phone tabs. `Message` buttons are visible but off until task 20.
- [ ] The manager compares screenshots with the prototype at three sizes, dark and light.

### Task 14: Today, books, services and trouble — *Executor*

**Files:** create `src/ui/today/{Stuck,StuckList,Projects,Services,ServiceList}.jsx`, `src/ui/parts/Notes.jsx`,
`tests/app/{books,states}.spec.js`.

- [ ] **Failing tests, then build:** port `shot-stuck.cjs`, `shot-states.cjs` and `shot-fail.cjs`. Add:
  - a failed services source shows "?" and "Not known"; old data is grey with its time;
  - `offline` and `clickup_down` each have their own sentence; `key_refused` shows the red note with the steps for a new key;
  - an ended session shows "Sign in again" linking to `/api/login`;
  - when the last good recording run is over 3 hours old, a note stands beside the services' waiting times;
  - "since at least 3 Jan" for a waiting time that is not exact; long counts say "counted Sunday"; Files Exceptions: counts only.
- [ ] The manager compares screenshots as in task 13.

### Task 15: Person panel — *Executor*

**Files:** create `src/ui/person/*`, `tests/app/person.spec.js`.

- [ ] **Step 1: Failing tests:** port `shot-panel.cjs` and `shot-keys.cjs`. Add: Escape closes and focus returns to the card; the
  address holds the person (`?person=`) so Back closes the panel; a person with no entries, no books and no leave shows a
  sentence in each part; a half-written message is still there after a reload and after signing in again, and gone after
  sending, discarding or `Sign out`.
- [ ] **Step 2:** Implement the day, the week, books in hand, leave with its balance, and the message box (send is off until task 20).
- [ ] **Step 3:** Checks pass. Manager deploys to the trial address; the owner looks at real numbers for a day and names any
  that differ from ClickUp. Differences are fixed before task 16.

---

# Step 4. Week, Leaves, Settings

### Task 16: Week — *Executor*

**Files:** create `src/ui/week/*`, `tests/app/week.spec.js`. Uses `teamModel`; add `lastWeekModel(data, settings, now)` to `src/model/team.js`.

- [ ] **Failing tests, then build:** port `shot-week.cjs`. Add: a Friday column appears only when someone worked on a day off; no
  single day is red; a day of leave shows as leave, not 0; last week is read-only; most behind first; before older hours load, last
  week says it is loading, not 0. Shapes on the first load.

### Task 17: Leaves — *Executor*

**Files:** create `src/model/leaves.js` with tests, `src/ui/leaves/*`, `tests/app/leaves.spec.js`.

**Produces:** `leavesModel(data, settings, now) → { offToday, requests:[{leave, othersOff, after, dueBooks, alreadyLogged}], broken:[Leave], calendar, dueWhileAway, balances }`

- [ ] **Failing tests, then build:** port `shot-leaves.cjs`. Add: requests come first only when some wait; a broken request shows
  what is missing and a ClickUp link, with no Approve; a request for days already logged by the lead says "Already logged by you" and
  suggests Decline; days at home are apart from leave; the calendar covers four weeks, two on a phone; who loses days on
  31 December. Approve and Decline are visible but off until task 21. Shapes on the first load.

### Task 18: Settings — *Executor*

**Files:** create `src/ui/settings/*`, `server/test/settings.test.mjs`, `tests/app/settings.spec.js`; modify `server/src/{index,store}.js`.

**Produces:** `PUT /api/settings` with `{version, settings}` → `{version}`, or 409 `conflict` with the current settings.

- [ ] **Step 1: Failing server tests:** bad settings → 400 naming the path; old `version` → 409 and nothing saved; a person who is
  not in the workspace → 400; another origin → 403.
- [ ] **Step 2: Failing screen tests:** port `shot-settings.cjs`. Add: 409 reloads and says "Changed on another device"; each message
  text has a feminine and a masculine box with a preview; a new workspace member is off and marked "New"; people without an
  Arabic name or form are listed as "Rules will not write to them yet"; Files Exceptions has no limits; the time of the last
  good run shows, in red after 3 hours; `Sign out` wipes the device and opens `/cdn-cgi/access/logout`.
- [ ] **Step 3: Implement** with §7's differences: Ramadan off, ClickUp's four leave types, ten action limits, "Three things"
  under ClickUp, steps for a new key that name the server's secret, long lists "once a day". The Rules box comes in task 24.
- [ ] **Step 4:** Checks pass. Deploy to trial. The owner fills in people: days, Arabic names, forms, and the leave form link.

---

# Step 5. The three writes

### Task 19: Writes on the server — *Executor*, large review (§ sensitive)

**Files:** create `server/src/writes.js`, `server/test/writes.test.mjs`; modify `server/src/index.js`.

**Produces:**
- `POST /api/message` `{id, user, text, rule?: {name, day, subject}}`
- `POST /api/leave/answer` `{id, taskId, answer: 'approved'|'rejected'}`
- `POST /api/leave/log` `{id, user, type, from, to}` → also `taskId`
- `POST /api/day/dismiss` `{user, day}` → `{ok:true}`
- The first three answer `{state:'sent'|'failed'|'unknown', at, code?, link?}`
- `sendMessage(env, now, {id, user, text, rule, toSelf}) → result`, used by task 23

- [ ] **Step 1: Failing tests:**

| Case | Expect |
|---|---|
| any write: no Access, another origin, no ID | refused, no ClickUp request |
| same ID twice in a row, and twice at once | one ClickUp write; the second gets the first one's state |
| message to someone hidden, or not in the workspace, or a user that is not digits | refused |
| a body with `toSelf`, or an empty user | ignored / refused: an empty list would write to the owner's own chat |
| the same ID while the first is still running, or `pending` for over a minute | `unknown`, never sent again |
| text empty, only spaces, or 2,001 characters | 400 |
| message | direct channel with exactly that one user ID, then one post to the channel ClickUp returned, as plain text |
| opening the channel fails | `failed` |
| the post gets no answer in 15 s, or a 5xx | `unknown`, never repeated |
| the post gets a 4xx | `failed` |
| the text of a message | not in the store, not in any log line |
| answer: task in another list; assignee not monitored; already approved; already rejected | refused, status untouched |
| answer: waiting request | `PUT` with `{status}` only |
| reject an approved request logged here / not logged here | done / refused |
| answer or log with a lost reply | reads ClickUp again and reports what is there |
| log: unknown type, `to` before `from`, over 60 days, no working day inside | 400 |
| log: overlaps an approved or waiting request read at that moment | refused with the days |
| log: the overlap read fails | refused, nothing created |
| log | one task: approved, assignee, both dates, type by option ID found by name, supervisor = owner |
| two leave logs at once for one person, 20 to 22 and 21 to 23 | one is created |
| a log that covers today | also skips every rule for that person today |
| supervisor refused when creating | set by a second call; if that fails too, the leave stands and the answer says so |

- [ ] **Step 2:** Fail, implement, pass. Save the ID with `INSERT OR IGNORE`, state `pending`, before calling ClickUp. For a leave log
  also insert one `leave_locks` row per day in one `db.batch()`, so a shared day fails the whole batch. Locks are freed when the log fails
  or is cancelled, and count for 10 minutes only; after that the overlap read sees the request itself. That read asks for the assignee,
  closed included, dates one day wider on both sides, and checks the days again in code. Task name: `Leave – <full name>`. Dates are
  sent as `dayStart(day)` + 4 h. Type options come from the leave list's fields. `link` is the chat for a message, the task for leave.
- [ ] **Step 3:** Manager's full review, then an independent read-only review of the same changes.

### Task 20: Messages on the page — *Executor*

**Files:** create `src/data/outbox.js` with tests, `src/ui/parts/{Toast,Compose}.jsx`, `tests/app/messages.spec.js`; modify the screens
that hold `Message` buttons.

**Produces:** `queue(action) → id`, `undo(id)`, `sendNow(id)`, `discard(id)`, `useOutbox() → {waiting, unsent, results}`

- [ ] **Step 1: Failing outbox tests:** nothing leaves before 5 s; `undo` at 4.9 s sends nothing; pointer or keyboard focus on the
  toast stops the clock and leaving it resumes; page closed at 3 s → the next opening lists it as unsent and does not send it; a
  double press queues once; `sendNow` keeps the same ID; `unknown` is never sent again.
- [ ] **Step 2: Failing screen tests:** port `shot-messages.cjs`. Add: full name and photo beside `Send` and in the toast; "Sent" only
  after the server says so; a failure keeps the text; "Not sure it was sent" links to the chat; writing is off while ClickUp does
  not answer; a message to three people where one fails names that one; someone without a form gets the text to complete; a stuck
  book with two assignees asks who; with none says "No one assigned".
- [ ] **Step 3:** Implement; all checks pass.

### Task 21: Leave on the page — *Executor*

**Files:** create `src/ui/parts/{LogLeave,Decline}.jsx`, `src/ui/today/Unexplained.jsx`, `tests/app/leave-writes.spec.js`; modify
`src/ui/leaves/*`, `src/ui/person/*`, `src/ui/today/Card.jsx`. Uses task 20's outbox.

- [ ] **Failing tests, then build:** Approve waits 5 s with Undo; Decline offers the text and can skip it; the decline message goes
  only after the status changed; `Log leave` → today → Sick → after 5 s the card says "On leave"; the "leave logged" text shows with
  its switch and goes only after the leave is confirmed; `Cancel this leave` shows only on leave logged here; the quiet line lists
  unexplained days with `Log leave`, `Ask`, `Dismiss`, and goes when hours arrive.

### Task 22: First real writes — *Manager + owner*

- [ ] Deploy to trial. With the owner present and reading each result in ClickUp: a message to the owner; `Log leave` for the owner,
  then `Cancel this leave`; a request filed by the owner through the form, then declined from Lighthouse.
- [ ] Check in ClickUp that only those things changed. Then the owner sends the first message to a member, by their own press.
- [ ] Until this passes, no member receives anything.

---

# Step 6. Standing rules

### Task 23: Rules on the server — *Executor*, large review

**Files:** create `src/rules/standing.js` with tests, `server/src/rules.js`, `server/test/rules.test.mjs`; modify `server/src/{record,index,store,writes}.js`.

**Produces:**
- `ruleDue(rule, now, s, trialDay) → 'no'|'due'|'missed'`: due from its time to 45 minutes after, but never past 15:00, on a working
  day, when it and the main switch are on, and never before `trialDay`
- `mayWrite({user, now, rule, writes, skips, s}) → {ok} | {ok:false, why:'skipped'|'today'|'week'|'form'|'hours'}`
- `ruleWriteId(rule, user, day, subject) → string`
- `runRule(env, now, rule)`; `pickJob` returns `{job:'rule', rule}` before any other job
- `POST /api/rules/skip` `{user, day, rule?}`

- [ ] **Step 1: Failing tests** (real `now` values, both clock changes included):

| Case | Expect |
|---|---|
| 10:20, 10:30, 11:14, 11:16 for a 10:30 rule | no, due, due, missed |
| 15:00 and 15:10 for a 15:00 rule; 15:01 for a 14:30 rule | due, missed; missed |
| Friday, a holiday, main switch off | no |
| seen: someone starts one minute before | nothing sent |
| unexplained: they are working today, and Sunday still has nothing | sent |
| approved or waiting leave today; skipped today; hidden; no form | nothing sent |
| timers, entries or leave cannot be read, or the entries answer is not complete | nothing sent to that person |
| two runs at once, and a second run in the window | one message each |
| a run cut off after 3 of 8 people | the next run sends the other 5 |
| the lead already wrote to them today; a rule did; two rules did this week | nothing sent; `unknown` counts as written, `failed` does not |
| seen and unexplained both fit | only seen |
| unexplained on Sunday | looks at Thursday |
| the person logged the hours, or the day was dismissed | nothing sent |
| trial day | goes to the owner's own chat, member's name on top; does not count toward the member's limits |
| the working day after | goes to the member |
| rule switched on at 11:00 for 10:30 | nothing at 11:10; the trial is the next working day |
| rule switched off and on again | a new trial day |
| a rule message pressed on the page: over the limit, or an ID that does not match rule, person, day and subject | refused by the server |
| reminder | only to the owner; counts waiting requests and services whose latest action is Ready for Client, Client Feedback Received or Approved; none → nothing |
| behind or stuck in the server run | never: they belong to the page |
| more than 45 outgoing requests needed | stops before the limit and goes on in the next run |

- [ ] **Step 2:** Fail, implement, pass. Per person, right before sending: timer, the entries of the day in question, leave covering that day and
  today, then the two chat requests. An entries answer is complete when it is a 200 with a `data` array. At most 8 people a run. The
  workspace's members are read once a run. `PUT /api/settings` replaces the row in `rule_trials` when a rule goes from off to on: today if
  its time is still ahead on a working day, else the next working day. `POST /api/message` with `rule` builds the ID itself and applies
  `mayWrite` and the trial.
- [ ] **Step 3:** Manager's full review, then an independent read-only review. Then measure §13 item 7 on trial with every rule in its trial day.

### Task 24: Rules on the page — *Executor*

**Files:** create `src/ui/today/{Ready,Coming}.jsx`, `src/ui/settings/Rules.jsx`, `tests/app/rules.spec.js`; modify `src/model/team.js`.

**Produces:** `preparedMessages(team, books, data, settings, now) → [{rule, user, text, books?}]`, `comingMessages(...) → [{rule, user, at}]`

- [ ] **Step 1: Failing tests:** Behind appears Wednesday from 11:00 for more than 3 hours, not at 10:59, not at exactly 3 hours; a
  stuck book appears once, on the day it passes its limit; two stuck books of one person are one message; services in "Ready to send",
  "With the client" or "Client replied" are never prepared for a member; before 10:30 the coming list names who has not started, with
  `Cancel`; `Skip today` hides the person from both lists; two rule messages this week → "Better to talk in person"; a missed rule
  says so; a rule in its trial says "to you only today"; a rule set to "by itself" for Behind or Stuck says it needs the page open, sends at its time while it is,
  sends nothing when the page opens after the 45 minutes, and once only with the page open on two devices.
- [ ] **Step 2:** Implement `Send`, `Edit`, `Skip`, `Skip today` on the card, and the Rules box: main switch, and per rule a switch, a
  time and the way of sending. Rule messages pressed or sent by the page carry `rule`, so the server applies the same limits.
- [ ] **Step 3:** All checks pass.

### Task 25: Trial days — *Manager + owner*

- [ ] The owner switches rules on one at a time, in the table's order. Each spends its first working day writing to the owner only.
- [ ] After each trial day: were the right people named, at the right time, with the right words? A wrong name or a wrong "not started"
  switches the rule off until it is explained.

---

# Step 7. Release

### Task 26: Quality pass — *Executor*, then the manager

**Files:** create `tests/app/{a11y,contrast}.spec.js`; fixes where they fail.

- [ ] Port `shot-a11y.cjs` and `contrast.cjs`: contrast 4.5:1 for every text and state in both themes, 44 px targets, every action by
  keyboard, focus never lost, names read by a screen reader. Run the whole suite in WebKit and Firefox as well.
- [ ] Cases on trial data: 300 stuck books, a 200-character title, an Arabic title with English and numbers, a person with no photo.
- [ ] *Manager + owner:* a real phone, Safari and Firefox: open, install to the home screen, end the session and sign in again, lose
  the connection and get it back.

### Task 27: The week beside the old site, then the switch — *Manager + owner*

- [ ] The owner uses the trial address for a week. Each wrong number is written down, explained and fixed with a test.
- [ ] The owner approves in writing. Only then: merge `v3` into `main`. This also removes the leftover settings file.
- [ ] Replace the Pages workflow's build with one small folder, `old-address/`: a page that sends people to the new address (from a
  repository variable, not in the code), and a `sw.js` that unregisters the old service worker and clears its caches. Without it,
  installed copies keep opening the old app.
- [ ] Check: the old address on a phone that had the old app installed opens the new one. The owner makes a new ClickUp key, saves it
  as the server's secret, and deletes the old one.
- [ ] Delete merged branches; tag the last old version `v1-final`.

---

## Where each part of the spec is built

| Spec | Tasks |
|---|---|
| 5.1 Access | 1, 3, 10, 11, 14 |
| 5.2 Store | 2, 18 |
| 5.3 Reading | 8, 11 |
| 5.4 Recording | 2, 3, 14, 18 |
| 5.5 API, 5.6 Writes | 1, 8, 18 to 21, 23 |
| 5.7 Page | 9 to 18 |
| 6 Time, Live, Stuck, Services, Leave, Messages | 4, 5, 6, 7 |
| 6 Standing rules | 23, 24, 25 |
| 7 Screens | 10, 12 to 18 |
| 8 Leave not filed | 6, 19, 21 |
| 9 Failures | 11, 13, 14, 18, 20 |
| 10 Quality | every task, 26 |
| 11 Order | the seven steps |
| 13 To check | 3, 23 |
