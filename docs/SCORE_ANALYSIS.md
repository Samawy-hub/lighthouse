# Score analysis

Phase 1.2 of `docs/v2/PLAN.md`. All numbers below come from running the current
`calculateMemberScore()` (`src/utils/scoreCalculation.js`) with weights 40/20/30/10, a task baseline of 3 per day,
a 6.5 h target and a one-day range. The scenarios are invented; no real member data is used.

## Current formula

| Part | Weight | Measure |
| --- | --- | --- |
| Tracked time | 40 | tracked ÷ 6.5 h, capped at 1 |
| Tasks worked | 20 | distinct tasks ÷ baseline, capped at 1 |
| Tasks done | 30 | done ÷ (tasks − excluded) |
| Compliance | 10 | hours inside the work window ÷ 6.5 h |

## Scenarios (current formula)

| # | Day | Tracked | Tasks | Done | In window | Score | Time · Worked · Done · Compliance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Steady day | 6.2 h | 3 | 2 | 6.2 h | **87.7** | 38.2 · 20 · 20 · 9.5 |
| 2 | Long hours, nothing finished | 8 h | 2 | 0 | 6.5 h | **63.3** | 40 · 13.3 · 0 · 10 |
| 3 | Many small tasks | 5 h | 10 | 9 | 5 h | **85.5** | 30.8 · 20 · 27 · 7.7 |
| 4 | One big task all day | 6.5 h | 1 | 0 | 6.5 h | **56.7** | 40 · 6.7 · 0 · 10 |
| 5 | Off-hours worker | 6.5 h | 3 | 2 | 1 h | **81.5** | 40 · 20 · 20 · 1.5 |
| 6 | Half-day leave | 3.25 h | 2 | 1 | 3.25 h | **53.3** | 20 · 13.3 · 15 · 5 |
| 7 | Over the band (9 h) | 9 h | 3 | 2 | 6.5 h | **90.0** | 40 · 20 · 20 · 10 |
| 8 | Same as 1, finished work waiting in review | 6.2 h | 3 | 0* | 6.2 h | **67.7** | 38.2 · 20 · 0 · 9.5 |
| 9 | Short day, everything done | 4 h | 2 | 2 | 4 h | **74.1** | 24.6 · 13.3 · 30 · 6.2 |

\* Review/QC statuses have ClickUp type `done` but are counted as in progress (AUDIT A-010).

## What the numbers show

1. **Hours beat output.** 9 h with the usual output (90) outranks a steady 6.2 h day (87.7); a day spent on one long
   task that is not finished yet scores 57 even with full hours. Nothing rewards staying inside the 6–6.5 h band.
2. **The workflow is punished, not the person.** Moving work to review counts as zero done (87.7 → 67.7).
3. **Leave is punished.** A half day of leave gives 53 for a full half day of work (A-013/A-014).
4. **Compliance is small but blunt.** A member who works 6.5 h in the evening still loses 8.5 points, which is fair
   only if the team really needs daytime overlap. The window should stay configurable.
5. **Many small tasks are fine.** 10 tasks / 9 done scores well even with 5 h, which is reasonable.

## Recommended formula (Phase 3.3 mode `v2`, offered next to `classic`)

| Part | Weight | Measure |
| --- | --- | --- |
| Time in band | 40 | tracked ÷ (6 h × available days), capped at 1. Hours above 6.5 h earn nothing more and raise the overwork flag |
| Tasks worked | 15 | distinct tasks ÷ (baseline × available days), capped |
| Progress | 35 | (done + ½ × tasks moved forward a status) ÷ tasks. "Done" = status mapped as done in Settings (default: ClickUp types `closed` and `done`) |
| Compliance | 10 | hours in the work window ÷ (6 h × available days) |

"Available days" subtracts full and half-day leave, so a half-day target is 3 h.

| # | Day | Classic | v2 |
| --- | --- | --- | --- |
| 1 | Steady (third task moved forward) | 87.7 | 94.2 |
| 2 | Long hours, nothing finished | 63.3 | 60.0 |
| 3 | Many small tasks | 85.5 | 88.2 |
| 4 | One big task, moved to the next status | 56.7 | 72.5 |
| 5 | Off-hours worker | 81.5 | 85.8 |
| 6 | Half-day leave | 53.3 | 91.3 |
| 7 | 9 h (no extra credit, overwork flag on) | 90.0 | 94.2 |
| 8 | Finished work in review | 67.7 | 94.2 |
| 9 | Short day, everything done | 74.1 | 78.3 |

Scenario 7 ties scenario 1 on purpose: the extra 2.5 h is shown as overwork, not as a better score.
"Moved forward" needs the status history of each task; ClickUp exposes it per task (time in status), so Phase 3 must
check its request cost before switching it on. Without it, the `v2` mode still fixes scenarios 6 and 8.

## Alternative (Phase 3.3 mode `indicators`): four separate indicators, no single score

Show four small gauges per member and let the reader judge:

- **Hours** — tracked vs the 6–6.5 h band (under / in band / over)
- **Output** — tasks done today and this week
- **Flow** — tasks moved forward, tasks stuck in the same status for more than N days
- **Overlap** — share of hours inside the work window

This removes ranking arguments and is more honest, but it gives no one-glance ordering of the team. Recommendation:
keep a score (people asked for one) but show these four as its breakdown in the member modal.

## Decision for Phase 3

Keep **classic** as the default (plan rule 3.3), add **v2** and **indicators** as options in Settings, and fix the inputs that are
wrong in both modes: done by status type (A-010), leave targets (A-013, A-014), clipped hours (A-011).
