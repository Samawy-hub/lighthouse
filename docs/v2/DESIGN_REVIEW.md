# Lighthouse v2 — Design and UX review (Phase 7)

Captured with `tests/audit/design-review.spec.js` (fictional data, a believable working day: 3 working, 3 offline,
2 on leave, 3 at-risk tasks, Arabic and English task names). 128 screens: 375 / 768 / 1440 px × True Black and
Noir Glass. Images stay out of git (`docs/audit-screens/design/`).

Who uses it now: Islam, and his manager to look (D-019). The interface stays in English.

## The user journey today

| Step | What Islam wants | What the app does now | Where it stalls |
| --- | --- | --- | --- |
| 1. Open the app | "Is anything wrong right now?" | Needs attention opens the page (good). | On a phone it fills the whole first screen; who is working is two screens down (A-110). |
| 2. Who is working | Names and what they work on | Team Status shows initials only; full member cards start about 1 350 px down on desktop, 3 700 px on a phone. | Initials without names; Projects Breakdown sits between the summary and the people (A-111). |
| 3. One person | Their day, their hours against 6–6.5 h | Member detail opens with a timeline. | "Efficiency 89% tracked / session span" and a % of the maximum read as scores, not as "on target" (A-116). |
| 4. A task at risk | Open it in ClickUp | One tap from the panel (good). | None. |
| 5. Leaves | Who is off today and next | Chips at the top and one card per person. | Switching tab keeps the old scroll position, so the page opens in the middle (A-113). |
| 6. The week | A summary to keep or show the manager | Nothing yet. | Weekly report (new, A-130). |
| 7. Settings | Change a rule | 9 tabs. | On a phone the tabs are emoji only, without words (A-114). |

## Findings

Severity: High = misleads or blocks; Medium = slows the main questions; Low = polish.

### Navigation and header
- **A-101 — "Feed" in the mobile bottom bar does nothing — High.** `MobileBottomNav.jsx:53`, `App.jsx:463` (`// TODO`).
  The tab lights up and the page under it stays the same. Remove it, or make it the Needs attention list.
- **A-102 — The status pill shows "Connected · 16/100" — Medium.** `Header.jsx`. 16/100 is the ClickUp request budget,
  which means nothing to the reader. Show what matters: "Updated 1 min ago", and a clear "Data is 10 min old" or
  "Can't reach ClickUp" state (ties to gap "clear stale / error status").
- **A-103 — On a tablet the pill wraps to two lines and touches the logo — Low.** 768 px header.
- **A-104 — Emoji as icons — Medium (brand).** Tabs (🏠 📅), Settings tabs (🔗 👥 📊 …), stat labels (⏱️ ✅ ☕ 📊),
  insight (💡). They render differently per device and clash with the line icons used elsewhere. One icon set.

### Dashboard
- **A-110 — On a phone the first screen is only Needs attention — Medium.** Team status (who works now) is out of view.
  A compact "3 working · 3 offline · 2 on leave" line should sit above or beside it.
- **A-111 — People are far down the page — Medium.** Desktop: summary cards, then six Projects Breakdown cards (all
  "1 active task · 0%"), then members. Projects carry little news for the space they take; fold them into one row or
  move them under the members.
- **A-112 — Running task labelled "Paused" — Medium.** `utils/clickupTask.js:85`, `sync/transform.js:90`: when the
  task's details are missing, the card shows "PAUSED" next to a running timer. Show nothing instead of a guess.
- **A-115 — Team Status shows initials only — Low.** Names on hover only; on touch there is no hover.
- **A-117 — Tasks Progress "0/24 · 0% done" in red early in the day — Low.** Completion is a weekly signal; a red
  ring at 11 AM reads as a problem.
- **A-118 — Arabic titles cut on the wrong side — Medium.** Panel, cards and member timeline truncate Arabic names
  at the start ("… النهائي للكتاب"). Truncation must follow the text direction.

### Member detail and details modals
- **A-116 — Percentages read as scores — Medium.** "6h / 6h–6h 30m (92%)" and "Efficiency 89%" for a day inside the
  band. Show the band state in words: Under / On target / Over.
- **A-119 — "Avg / Member" counts people on leave — Low.** Time Tracked Details divides by 8 with two people off.
- **A-120 — "Insight: Some members may need support…" — Low (tone).** Vague and judges people. Say the fact:
  "2 people are under 6 h today".

### Leaves
- **A-113 — New tab opens at the old scroll position — Medium.** Mobile and desktop; scroll to top on tab change.
- **A-121 — Every card repeats four empty quota bars — Low.** 8 × 4 bars of "0/30" push the useful part (who is
  off, what is next) down. Lead with today and upcoming; quotas on the person's page.

### Sign-in
- **A-122 — Sign-in says "Team Monitoring Dashboard" — Low (tone/brand).** "Monitoring" frames the team as watched.
- **A-123 — The Team ID hint breaks inside `{team_id}` — Low.** Long URL wraps mid-word at 1440 px.

### Settings
- **A-114 — Settings tabs on a phone are emoji only — Medium.** No words, nine look-alike icons, partly off screen.

### Brand
- **A-124 — The logo reads "LIGHTHOUSC" — Medium (brand).** The display font draws E like a C. A wordmark needs
  to read right at first glance; adjust the last letter or pick another display font.
- **A-125 — Theme names — Low.** "Noir Glass" is the light theme. Name themes by what they are: Dark, Light.

### Carried from Phase 1
A-050 (code splitting), A-051 (font precache), A-052 (update banner), A-060 (first screen; partly done by Needs
attention), A-061, A-062 (mobile page ~7 000 px), A-044.

## New: weekly report
- **A-130 — Weekly report.** Journey: Thursday afternoon (end of the Sun–Thu week) Islam opens Report, sees the week
  in one screen, and can save or print it for his manager. Content: hours against the band per person and team,
  days under / on / over, leave taken, tasks done and moved, at-risk tasks that ended late, and what carries into
  next week. Design shown with the two directions.

## Identity and the two directions (17 Dec 2026)

Shared by both directions:
- Name stays Lighthouse. Wordmark in Inter Semibold (fixes A-124). The mark is a small tower with an amber beam, also used as the app icon.
- Type: Inter for the interface, IBM Plex Sans Arabic for Arabic task names, tabular figures everywhere. Arabic titles are cut on their left (A-118).
- Colours carry one meaning each: Working green, Break amber, Offline grey, Leave violet, Beam amber for focus, Over band blue, and red only for overdue tasks.
- One outline icon set beside words, no emoji (A-104, A-114). Themes named Light and Dark (A-125).
- Voice: hours against the 6h to 6h 30m band, no efficiency percentages or verdicts (A-116, A-120). Header says "Updated 12 seconds ago" (A-102).
- Navigation: Today, Week, Leaves, Weekly report. The empty Feed tab goes (A-101).

Direction A, Daylight: light first, people as cards with a band bar and a pace tick, attention and leave in a side column.
Direction B, Night watch: dark first, a side rail, and each person's day drawn as a timeline from 8:00 to 17:00 with a "now" line.

Weekly report (A-130): journey of five steps (open, check, explain, share, manager reads), a five-screen flow, and an A4 page: headline sentence, four figures, hours by person per day, tasks that need a word, what moves to next week, and the team lead's notes. Notes stay in Lighthouse and never go to ClickUp.

Waiting on Islam: pick A or B (or a mix).

## New direction after review (18 Dec 2026)

Islam turned down both directions above. Reasons, in his words summarised: the desktop sidebar is too traditional, the colours feel washed out while the green in the bars is too loud, each person's start time must be visible, the status summary needs avatars, and the Leaves and person screens needed real work. Directions A and B are kept above only as history.

A design research pass (sources on product craft, presence UI, time tracking, leave tools, OKLCH colour and Arabic type) set these rules for v2:

- **Navigation:** a slim top bar with Today, Week, Leaves and Report on desktop (keys 1 to 4), Settings behind a gear. A four-item bottom bar with labels on Android. No sidebar.
- **Colour:** tinted blue-grey neutrals. Chroma is capped by area: large fills stay near neutral, status colour appears only in dots, rings and thin marks. Actual hours are a dark neutral bar; the 6h to 6h 30m band is the one green mark; hatched magenta only past 6h 30m. Light and dark tokens are in the prototype's CSS.
- **Type:** IBM Plex Sans with IBM Plex Sans Arabic, tabular figures, task names in `<bdi>`.
- **Today:** a status summary of avatars grouped by Working, Break, Offline and On leave, each with its start time; one row per person with status, "Started 09:12", current task, a day lane on a shared 08:00 to 18:00 axis with a now line, and today's total against the band.
- **Leaves:** off today and next week as chips, a two-week wall chart with Fridays and Saturdays folded, holidays shaded, overlaps counted in the header; balances under the chart. Phone gets an agenda list.
- **Person:** a drawer on desktop, a full page on phone: status and start, today against the band with the day lane, the week as five tiles, sessions with breaks, tasks this week, leave balances, and ten weeks as discrete labelled states. No percentages and no ranking.
- **Weekly report:** a headline sentence, a "Needs attention" list, the week grid, next week's leave and holidays, an "as of" footer.
- **Not used:** KPI tiles, coloured card borders, emoji, gradients, glow, decorative sparklines, rings and percentages.

The clickable prototype of all screens, in light and dark, desktop and phone, uses made-up names only. Its source is kept outside the repo until Islam approves it; then the screens are built in the app and this section becomes the spec.
