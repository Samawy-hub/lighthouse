# Lighthouse dashboard: design

Date: 2026-12-25. Status: approved by the owner (D-19), with the Arabic messages and standing rules added after it (D-20).
Reviewed by an independent model; its findings are worked in.

This repository is public. This document holds no real names, workspace IDs, list IDs or team numbers. They live in the
private status file and in the server's settings. All examples are invented.

## 1. Why

One person leads a remote team that digitizes books, makes audiobooks and sells publishing services (covers,
typesetting). They open Lighthouse several times a day, on a computer and on a phone, to answer five questions fast:

1. Is everyone working?
2. Who is behind on the week?
3. Which books are stuck?
4. Which services wait for us?
5. Who is off, and which leave needs an answer?

ClickUp holds the facts but answers none of these in one look. Success: the lead sees what needs them within
seconds of opening the page, acts from there, and trusts the numbers enough not to check ClickUp.

## 2. Goals, non-goals, anti-goals

**Goals.** Answer the five questions on one screen. Act in one or two presses: message a person, answer a leave request,
log leave for someone. Let standing rules do the routine asking. Keep the history that ClickUp does not keep. Stay honest when data is old or missing.

**Non-goals.** Pages for team members, scores or rankings, editing books, live notifications, reading chat, an AI
summary, half days of leave (ClickUp has none), who moved a book (ClickUp does not say).

**Anti-goals: a failure even if it works.** A tool that polices people or marks single days red. A message that
reaches the wrong person, or that nobody asked for: a message leaves only by the lead's press or by a rule the lead
switched on. A number that looks current when it is not. A crowded or loud screen.

## 3. Constraints

- The look and behaviour of prototype version 15 are approved and frozen (D-17). It is one HTML file kept outside this
  public repo; every build brief gets its path. Where this document and the prototype differ, this document wins.
  Section 7 lists every known difference.
- Interface in English. Messages to members in Egyptian Arabic (section 6, Messages). Book titles are Arabic and English mixed. Dark opens first, light is available.
- Time zone Africa/Cairo by name, never a fixed offset: Egypt changes its clock in summer.
- Free plans only. On Cloudflare's free plan one run of the server gets 10 ms of processor time and 50 outgoing
  requests. Waiting for an answer does not count as processor time. Large lists must not be processed on the server.
- One ClickUp key. The lower ClickUp plans allow 100 requests a minute.
- Only one email can open it (D-07, which replaces D-019 in `docs/v2/DECISIONS.md`).
- The current site stays up, untouched, until the owner approves the new one.

## 4. Approaches

| Approach | Gives | Costs |
|---|---|---|
| A. New look on the old app | Least new code at first | The old screens are built around scores the owner removed. The old leave, status and stuck rules contradict section 6. Nothing is recorded while the page is closed |
| B. Server that reads and stores everything, day and night | The page opens on ready numbers | Processing whole lists does not fit 10 ms. The most parts to build and to break |
| **C. New screens and new rules in the page, with a small server** | The page does the heavy work on the device. The server guards the key, makes the three writes, records only what ClickUp forgets, and runs two light rules | The first load of the day takes a few seconds while the page reads ClickUp |

**Chosen: C.** This is the builder's call, not the owner's. An earlier draft chose B. The independent review argued
that only one thing really needs a server working while the page is closed, the day a service's Current Action changed,
and the processor limit confirmed it. Unexplained days (section 8) are worked out when the page opens.

## 5. Parts

```
phone / computer ──> Sign in with Google (one email) ──> Worker ──> ClickUp (named reads, three writes)
 rules, screens,                                           │
 last data                                                 └──> D1 store (settings, action history, writes)
                          a run every 10 minutes ──> Worker ──> action changes, long lists, standing rules
```

### 5.1 Sign-in
Changed on 2026-12-25 (D-27, D-28): Cloudflare Access asks for a payment method, so the Worker signs people in itself.
- The app and its API share one address, so there is no cross-origin setup and no token to type. The page is public and
  empty: every answer with data needs a session.
- `/api/login` leads to Google (authorization code, PKCE, state, nonce). `/api/callback` takes the code to Google and lets
  in the one allowed, verified email. Anything missing or unclear is refused.
- The session is a random token in an HttpOnly cookie for 30 days, and its SHA-256 in D1. Every request checks the row,
  its time and that its email is still the allowed one. Signing out deletes the row; deleting all rows signs out every device.
- Without a session the answer is 401 `signed_out`. The page says "Sign in again", never "no connection". Each time it is
  shown again it asks the server once whether there is a session now, and goes on if there is: on an iPhone the sign-in can
  happen in a sheet over the installed app.
- Signing out ends the session first, then removes the data from the device, in every open tab.

### 5.2 Store
One D1 database: settings (with each person's Arabic name and form), the action history, counts of long lists, dismissed days, and the log of writes. The phone
and the computer therefore show the same settings. The ClickUp key is a Worker secret and never reaches the store, a log
or the page. The workspace, the leave list and the services folder are server configuration, not editable settings.

### 5.3 Reading ClickUp while the page is open

| What | How often |
|---|---|
| Running timers, today's time entries, changed tasks | `GET /api/live`, about every 6 seconds: the server says when |
| Settings and history (the store) | every 60 seconds |
| Open books, services, projects, leave requests, days at home, in full | on opening, then hourly. Changed tasks keep them new in between |
| Older time entries, back to the start of last week | on opening, then hourly, for late edits. Also before Behind is sent "by itself": then they are at most 5 minutes old |
| Members | on opening, then hourly |
| Changed tasks, asked for by the page itself | after a gap in the live answers, and after a leave was written |

- The page asks for named data ("timers", "leave"), never for a ClickUp address. The server builds the ClickUp request
  itself and passes the answer through without processing it.
- Reading stops while the tab is hidden and starts again at once when it is shown, or when the device is online again.
  One exception: when Behind or Stuck book is set to "by itself" and its time has come, a hidden tab reads what is due for
  2 minutes, at most every 5 minutes, so that a message never goes from old data.
- Every list is read to its last page. (The old code stops at the first 100 leave requests.)
- Each source stands alone. One failing source never blanks the others.
- The page keeps the last good data of each source on the device, with its time. It opens on that data, marked as old,
  while new data loads. `Sign out` deletes it. The copy carries the number of its shape: one with another number, or none, is
  dropped. If the page breaks, it drops the copy and reloads, once an hour at most; if it breaks again within the hour, it says so with a `Reload` button.
  Messages not sent yet and typed text are kept apart and stay.
- When ClickUp says "slow down", the page waits as told and shows the age of its data. ClickUp allows 100 requests a minute
  for the key. The live updates take about 60 a minute for 7 people, however many devices are open. The full lists, older
  entries and members are read by each device on its own and come on top.

**Live updates (`GET /api/live`).** What a member does in ClickUp shows on every open device within seconds.

On the server:

- One Durable Object reads ClickUp once for all open devices and keeps the last answer in memory, never in storage. Only a
  question from a page makes it read, at most every 6 seconds: today's entries, the changed tasks, and half of the running timers.
- When a timer and the entries disagree, the ended entry wins and the missing half is read again in the same tick.
- Changed tasks are kept for 10 minutes. Each look begins 2 minutes before the last good one, because ClickUp may list a change late.
- Every answer says when to ask again and for whom today's entries were read, and leaves out what the page already has.
- When too many tasks changed at once, the set begins anew and the page reads the changes itself.
- 7 people take 60 requests in a steady minute. The first tick reads every timer (3 more), and a start or stop can add one or two.
- When ClickUp says "slow down" nothing is asked until the time has passed, 5 minutes at most. When a whole tick fails, the next
  ones come after 12, 24, 48, then 60 seconds.
- Before a standing rule or a count, which may send 45 requests at once, the ticks come every 20 seconds for 2 minutes. If
  ClickUp was read in the last minute, that run first waits 45 seconds, so that any 60 seconds stay under 100 requests.

On the page:

- It asks again after the time each answer gives, one question at a time, and sends the version it has. All parts of an answer
  show together. When the page drops a part it had, it forgets the version and gets everything again.
- A person without an answer is not known, which is not "no timer". A running timer that no answer confirmed is not shown:
  not one kept on the device, nor one from before the page was hidden for more than 2 minutes.
- Each change comes once. The page keeps those of the last minutes, and applies them again after a full read that began before them.
- When the page's own knowledge is older than what the server still has, it reads the changes itself, at most once a minute,
  from 5 minutes before its last good look and at most 2 hours back.
- A part is marked as failed when there is an error and the part is older than 30 seconds or was never read. A refused key is
  told at once. After a lost question the page asks again after 6, 12, 24, 48, then every 60 seconds.
- A refused key or "slow down" stops the page's other reads of ClickUp. The live questions go on, and a good answer starts the rest again.
- The page goes by the server's time, so a wrong device clock changes nothing. The time on the screen moves every 10 seconds
  while someone works, has just stopped or is on break, otherwise every minute.
- An answer without news does not draw the page again. Newer times alone reach it every 30 seconds.

### 5.4 What the server records on its own
A run every 10 minutes does one small job:

- **Action changes.** It reads one services list per run, so each list is read about once an hour, and notes each
  service's Current Action and when it was first seen. Before the first day the waiting time is unknown and shows as
  "since at least 3 Jan", never as an exact number. Beside the history it keeps which services have an action that waits
  for the lead but a status that does not (on hold, blocked, done), so the reminder counts what Today counts.
- **Long waiting lists** (backlog, files waiting for a fix). Counted once a day, at night, over several runs. ClickUp
  gives no count per status, so pages must be read. The number shows the day it was counted.
- **Standing rules** (section 6). When a rule's time comes, that run does only the rule and leaves the other jobs to the
  next run.
- A run that fails is tried again by the next one. Settings shows the time of the last good run, and the page says so
  when it is more than 3 hours old.

### 5.5 API

| Route | Does |
|---|---|
| `GET /api/read/:source` | One named source from ClickUp, page by page |
| `GET /api/live?since=<version>` | Timers, today's entries and changed tasks for all devices, only what changed since that version |
| `GET /api/store` | Settings, action history, counts, dismissed days, recent writes |
| `PUT /api/settings` | Saves settings, validated on the server |
| `POST /api/message` | Sends a private chat message |
| `POST /api/leave/answer` | Approves or declines a request |
| `POST /api/leave/log` | Creates an approved request |
| `POST /api/day/dismiss` | Hides one unexplained day |
| `POST /api/rules/skip` | Skips one person for today, or cancels one coming rule message |

The old pass-through routes are removed. Every route that changes something also requires the app's own `Origin`,
`Sec-Fetch-Site: same-origin` and a JSON body, so another site cannot use the open session.

### 5.6 The three writes
The rule "read-only toward ClickUp" in `CLAUDE.md` changes to "exactly three writes". Nothing else can be written.

| Write | Server checks first |
|---|---|
| Private message (D-06) | The person is a member of the workspace and monitored. Text is present and at most 2,000 characters |
| Change a leave request's status to approved or rejected (D-08) | It reads the request from ClickUp at that moment: it is in the leave list, belongs to a monitored member, and still waits. A request logged from Lighthouse may also go from approved to rejected |
| Create a request in the leave list (D-18) | Monitored member, valid dates and type, no overlap with a waiting or approved request, read at that moment |

- Messages sent by a standing rule pass the same checks, log and write IDs. Their ID is built from the rule, the person,
  the Cairo date and the day or book they are about, so two runs cannot send the same one. The page's own ID of the press
  is kept beside it: the same press asked again hears how its message went, any other is refused as "today".
- For a press, the page waits 5 seconds with Undo before it calls the server. Pointer or deliberate focus on the toast pauses it.
- If the page is closed in those 5 seconds, nothing is sent. The device keeps it, and the next opening says "Not sent:
  the page was closed or asleep" with `Send now` and `Discard`.
- Every write carries its own ID. The server saves the ID before it calls ClickUp and refuses one it has seen, so a
  retry never sends twice. A repeated ID gets the saved result, or "pending" while the first request may still be running
  (60 seconds).
- The page waits 60 seconds for a write. When the answer is "pending" or never arrives, it asks again every 3 seconds with
  the same ID: while the server says "pending" until it knows the end, without any answer for at most 2 minutes from the
  first request. A request that never arrived goes out then, and never later.
- If ClickUp's answer never arrives, the write is marked "unknown" and never repeated blindly. For leave the server
  reads ClickUp again to find out. For a message the page says "Not sure it was sent", with a link to the chat.
- The page shows success only after ClickUp confirms.
- After an answer about leave, "Approved", "Logged" or "Not sure" stays in place of the buttons until a read of leave that began after the answer came. After a reload the buttons are off until the page has read leave.
  Then the list decides, so a second press cannot repeat a write.
- The log keeps kind, person, task, time and result. It never keeps the text of a message.
- A message to several people is one write per person. The result names anyone it did not reach.

### 5.7 Page
React, in the same repository. New screens built from the prototype: Today, Week, Leaves, Settings, and the person panel.
The rules in section 6 are written new. From the old code only the time formatting (`timeFormat.js`) and right-to-left
text (`typography.js`) helpers are kept, with their tests. Everything else on the page side is removed once the new
screens replace it: scores, ranking, list view, at-risk rules, compliance, old sync, cache and themes, key and token
sign-in.

## 6. Rules

### Time
- A week runs Sunday to Saturday. Working days are Sunday to Thursday (Settings). Friday and Saturday hours count
  toward the same week. A time entry that crosses midnight is split between the two days.
- Daily share = weekly hours ÷ the number of working days set in Settings, normally 5, whatever holidays the week has.
- The week's target is the sum of the shares of its working days, without holidays and approved leave days. A day is
  removed only once it is in ClickUp as approved leave, or is a listed holiday. A day at home removes nothing.
- **Behind** = the smaller of these two, shown when it is an hour or more:
  - shares of the working days already finished − hours done before today;
  - the week's target − all hours done this week, today included.
  So someone who has met the week is never behind. Hours done today on a day off count at once.
- Someone on leave today is never "behind".
- **Ramadan:** a switch with a first day, a last day and weekly hours, typed by the owner. Each day inside those dates
  takes its share from the Ramadan hours, each day outside from the normal ones. Off until switched on.

### Live state
The first line that fits wins:

1. **On leave:** approved leave covers today. If a timer runs, the card also says so.
2. **Working:** a timer runs. Nothing else counts as working.
3. **Stopped:** the last timer stopped less than 5 minutes ago. The card shows the time it stopped (D-30).
4. **On break:** it stopped 5 to 60 minutes ago.
5. **Finished:** it stopped 60 minutes ago or more.
6. **Not started:** no timer today, on a working day. Grey for the first hour of the working day, then red (D-11).
7. **Day off:** no timer today, on a day off or a holiday. Neutral, never red.

The 5 and the 60 are in Settings, and the 60 is always more than the 5. The 5 can be 0: then a stopped timer is On break
at once, and Stopped never shows. Stopped has the colour of On break, and the People filter counts it there. A stop
slightly in the future, because two clocks differ, counts as just now. A day at home does not change the state.

### Stuck
A book is stuck for either reason:

- **Due date:** today or past, and the book is not finished.
- **Time in its step:** it reached the step's limit.

Limits count working days after the day it arrived. A book that arrives on Thursday with a limit of 1 is stuck from
Sunday morning. One that arrives on a day off counts as arriving on the next working day.

Finished, not started and parked books are never stuck, not even by due date: closed statuses, backlog, blocked, hold,
and services On Hold. A step marked "none" has no time limit, but its due date still counts.

"Stuck today" counts books that became stuck today, by either reason. One list, most recently stuck first (D-13), then
earlier due date, then title.

While the project lists, or the time some book reached its step, are not known, the known stuck books are shown but no
count is, and the page says what is missing. It never says "Nothing is stuck" then. A book for which ClickUp has no such
time is judged by its due date alone.

| Where | Step: limit in working days |
|---|---|
| Digitization | in progress 3, qc 2, help 1 |
| Audiobooks | in progress 2, pending review 2, qc 2, in production none |
| Services, by Current Action | Working on it 3, Ready for Review 2, Ready for Client 1, Client Feedback Received 1, Awaiting Client 7, Revisions Required 1, Applying Revisions 1, Applying Client Feedback 1, Approved 1, Ready To Package 1 |
| Services with no Current Action | none |
| Files Exceptions | Never stuck. Shown as counts only |

All limits are editable.

### Services
Checked in this order:

1. Status final or delivered: finished, whatever the action says, because nobody clears the action after delivery.
2. Status blocked: not started. Status hold, or action On Hold: on hold.
3. Current Action decides the stage:

| Stage | Current Action |
|---|---|
| In work | Working on it, Ready for Review, Revisions Required, Applying Revisions, Applying Client Feedback, Ready To Package |
| Ready to send, our turn | Ready for Client |
| With the client | Awaiting Client |
| Client replied, our turn | Client Feedback Received, Approved |

4. No action: in progress, sample and qc are "In work". author review is shown apart as "No Current Action".

- qc and author review are typed "done" in ClickUp. Lighthouse must not treat them as finished, in services or elsewhere.
- An action or status Lighthouse does not know is shown by its own name under "No Current Action", never dropped.
- A service takes its due date from its project. The project is found by the Project field, else by the Book Title field,
  else by the task name without its service word ("Cover: The Quiet Port" becomes "The Quiet Port"). Titles must match
  exactly after spaces are tidied. No match or more than one: no date.

### Leave
- Type names are ClickUp's own: Sick, Without Cause, Family Affairs, Other. Every type, Sick too, comes
  out of one yearly number. There is no "Annual" type and no "Bonus". Read the option's name, never its position.
- Days are working days inside the range, without holidays. ClickUp's own field counts calendar days, so it is not used.
- A request across two years is split by day, each day in its own year.
- A day covered by two requests counts once. If one of them is Sick, it counts as Sick. Only approved requests use balance.
- Each person has two numbers in Settings: leave days a year (including days carried over) and days at home a month. How
  many of the used days were sick is shown, for information only. A rejected request uses nothing. The most that carries over is a setting, and Leaves shows who loses days on 31 December.
- Days at home are shown apart against their monthly number and never use leave balance.

### Messages
Every default text is Egyptian Arabic in the lead's own style: a greeting with the name, short lines, one question, no
formal words. The lead can edit each one in Settings.

- **Two forms.** Arabic verbs change with the person, so each text has a feminine and a masculine version. Settings holds,
  per person, the Arabic name used in messages and the form. Both are typed once by the lead and never guessed from a name.
- **Until both are filled in**, no rule sends to that person, and `Message` opens the text for the lead to complete.
- **While something that decides the text is not known** (timers, hours or leave), `Message` sends nothing by itself either: it
  opens the person panel with the text ready to edit.
- **The right person.** A message is addressed by ClickUp user ID, never by name. The full name and photo show beside
  `Send` and in the Undo toast. When two people share a first name, their full names show everywhere.
- The greeting is صباح الفل before 12:00 Cairo time and مساء الفل after.
- Words for numbers and days are built by code: يوم، يومين، ٣ أيام، ١١ يوم.

| Message | Goes to | Feminine | Masculine |
|---|---|---|---|
| Not started, A | the person | صباح الفل يا نور / لسه ما ظهرتيش النهاردة، كله تمام؟ / لو إجازة سجليها من هنا: {form} | صباح الفل يا عمر / لسه ما ظهرتش النهاردة، كله تمام؟ / لو إجازة سجلها من هنا: {form} |
| Not started, B | the person, in turn with A | صباح الفل يا نور، فينك النهاردة؟ / لو فيه حاجة قوليلي، ولو إجازة سجليها من هنا: {form} | صباح الفل يا عمر، فينك النهاردة؟ / لو فيه حاجة قولّي، ولو إجازة سجلها من هنا: {form} |
| Unexplained day | whose day it is | صباح الفل يا نور / يوم الأحد مالوش ساعات ولا إجازة عندي / كنتي إجازة ولا نسيتي التايمر؟ / لو إجازة سجليها من هنا: {form} | صباح الفل يا عمر / يوم الأحد مالوش ساعات ولا إجازة عندي / كنت إجازة ولا نسيت التايمر؟ / لو إجازة سجلها من هنا: {form} |
| Behind | the person | صباح الفل يا نور / ناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي / لو فيه حاجة معطلاكي قوليلي نحلها سوا | صباح الفل يا عمر / ناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي / لو فيه حاجة معطلاك قولّي نحلها سوا |
| Stuck book | the book's assignee | صباح الفل يا نور / أخبار "قهوة الصباح" إيه؟ بقاله ٤ أيام في in progress / قوليلي وصلتي لفين، ولو مستنية حد عرفيني | صباح الفل يا عمر / أخبار "قهوة الصباح" إيه؟ بقاله ٤ أيام في in progress / قولّي وصلت لفين، ولو مستني حد عرفني |
| Checking in | the person | مساء الفل يا نور / أخبارك إيه؟ الدنيا ماشية معاكي؟ / لو محتاجة حاجة أنا موجود | مساء الفل يا عمر / أخبارك إيه؟ الدنيا ماشية معاك؟ / لو محتاج حاجة أنا موجود |
| Sick leave logged | whose leave it is | ألف سلامة عليكي يا نور / سجلتلك إجازة النهاردة، ارتاحي | ألف سلامة عليك يا عمر / سجلتلك إجازة النهاردة، ارتاح |
| Other leave logged | whose leave it is | تمام يا نور، سجلتلك إجازة النهاردة / لو فيه حاجة غلط قوليلي | تمام يا عمر، سجلتلك إجازة النهاردة / لو فيه حاجة غلط قولّي |
| Leave declined | whose request it is | معلش يا نور، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر / فيه حد تاني إجازة في نفس الأيام / شوفي أيام تانية وابعتيهالي | معلش يا عمر، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر / فيه حد تاني إجازة في نفس الأيام / شوف أيام تانية وابعتهالي |
| Reminder | the lead only | عندك ٣ طلبات إجازة مستنية رد / و٢ خدمات جاهزة تتبعت للعميل | same |

"/" is a line break. Names, dates, books and numbers are filled in. The names above are invented.

- Stuck by due date: the middle sentence becomes ميعاده النهاردة or ميعاده كان امبارح, or gives the date.
- A book with several assignees: the lead picks. With none: no `Message`, and the row says "No one assigned".
- Leave belongs to the request's assignee, never its creator: some requests are created by an automation.

### Standing rules
The owner's choice (D-20). Each rule has a switch, a time and, for the first four, a way of sending: "by itself" or
"prepared, I press". Times are Cairo time.

| Rule | When | To | Default |
|---|---|---|---|
| Nobody seen | 10:30 on a working day, no timer yet | the person | by itself |
| Unexplained day | 11:00 on the next working day, once per day missed | the person | by itself |
| Behind | Wednesday 11:00, more than 3 hours | the person | prepared |
| Stuck book | 11:00, once when it passes its limit. Several books of one person make one message | the assignee | prepared |
| Waiting for the lead | 12:00, only when leave requests or services in "our turn" wait | the lead only | by itself |

- **Prepared** messages are worked out in the page, which already holds the books and hours. From the rule's time they
  show on Today as "Ready to send", with `Send`, `Edit` and `Skip`. They need the page open, and the server never reads
  whole book lists for them. Stuck services in "Ready to send", "With the client" or "Client replied" are never drafted
  to a member; they belong in the lead's reminder.
- If the owner switches Behind or Stuck book to "by itself", the page sends them at the rule's time only while it is
  open, and Settings says so. It sends only from data it has just read; if the reading fails, nothing goes.
- **Coming messages show first.** From the start of the working day, Today says who a rule may write to and when, with
  `Cancel`.
- **`Skip today`** on a card stops every rule for that person until midnight, for someone who told the lead privately.
  `Log leave` does the same.
- **Right before sending**, the server reads that person's timers, today's entries, approved and waiting leave, and
  holidays again. If they started or are off, nothing goes. If any read fails or is incomplete, nothing goes: missing
  data must never look like "not started".
- **Limits per person:** one rule message a day and two a week, over all rules. A message the lead sent that day also
  counts. When several rules fit, the order is the table's. After two in a week, Today suggests talking in person.
- **Hours:** never before 10:00 or after 15:00, never on a day off or holiday. A rule that misses its time by more than
  45 minutes is skipped, not sent late, and Today says so.
- **Trial.** A rule newly switched on writes to the lead only, on its first working day, with the member's name on top.
  From the next day it writes to the team, unless the lead switches it off. For a rule that sends by itself, a trial day
  that passed without a trial moves to the next day the rule runs: when the server could not finish its rule that day, or
  when the lead got no trial message of a rule the page sends (no page was open, or nobody was behind or stuck).
- One switch stops all rules.
- **Never by a rule:** approving or declining leave, logging leave, anything to a client.

## 7. Screens

All as in prototype 15. Points a builder must not lose:

- **Today.** Blue panel with five counters in a fixed place: not started, behind, stuck today, services that need us,
  leave requests. Each opens its list. Then people, stuck books, projects, services. On a phone these four are tabs.
  A service shows how long it waits in working days, the same number here and in the person panel.
- **Week.** Five days per person, total against target, last week read-only.
- **Leaves.** Requests first when any wait, with who else is off and what the balance becomes; four-week calendar; books
  due while someone is away; balances.
- **Settings.** One page: hours, Ramadan, limits, messages, people, live state, leave and holidays, ClickUp lists.
- **Person panel.** The day, the week, leave and a message box.

**Where the build differs from the prototype:**

| Prototype | Build |
|---|---|
| Its own sign-in screen | A note with a button that opens Google's |
| Ramadan is on, as an example | Off until switched on |
| Leave types include Annual and Bonus | ClickUp's four names |
| Five service actions have no limit | One working day each |
| Files Exceptions can be stuck | Counts only |
| No way to log leave | `Log leave` on the card and in the person panel, `Cancel this leave` on leave logged there |
| Nothing about unexplained days | The quiet line in section 8 |
| Message texts in English, one form | Egyptian Arabic, two forms per text |
| No standing rules | A Rules box in Settings, "Ready to send" and coming messages on Today, `Skip today` on the card |
| People has quotas only | Also the Arabic name and the form |
| Long lists are counted hourly | Once a day, with the day shown |
| "It changes only two things" in Settings | Three things |
| Steps for a new key mention a settings file and a restart | Make a new key in ClickUp, save it as the server's secret |

## 8. Leave that was not filed

Most leave reaches ClickUp days after the absence, so on the day itself nobody can tell "off" from "late".

**The lead knows (D-18, the owner's choice).** A card that is not started has `Log leave` beside `Message`. It opens a
small menu: the day (today already chosen, or other dates) and the four types. Choosing a type sends it. After the
5 seconds, ClickUp has an approved request with the member as assignee, and the card says "On leave". The person panel
has `Log leave` too, for any date.

**The member is told.** They get the "leave logged" message in section 6. The menu shows this text with a switch to skip it. It is sent only after the leave is confirmed.

**The lead does not know.** The "not started" message ends with the link to the team's leave form. The link
is in Settings, must start with `https://forms.clickup.com/`, and can be emptied.

**The day passed.** A past working day with no hours, no leave, no waiting request and no holiday is
"unexplained". A quiet line under the blue panel shows it: "Nour, Sun 20 Dec: no hours, no leave", with `Log leave`,
`Ask` and `Dismiss`. It covers this week and last week, and is not a sixth counter. It leaves by itself when hours or
leave arrive. The weekly target does not change until then.

**Corrections.** `Cancel this leave` in the person panel turns a request logged from Lighthouse to rejected. Anything
else is edited in ClickUp. If the member files the same day too, the request says "Already logged by you" and suggests
Decline; the day counts once.

**Known side effect.** The leave list already has an automation that sends the lead a private message for every new
request. It will also fire for leave the lead logs. Changing it is the owner's choice, in ClickUp.

## 9. When something fails

| State | The page shows |
|---|---|
| Loading for the first time on a device | Shapes in place of content |
| One source failed | A note naming it. Its numbers say "not known", never zero |
| ClickUp does not answer | Last data, grey, with its time. Writing is off |
| The key is refused | A red note with the steps to replace it |
| The page cannot reach the server | Same as no answer, with a different sentence |
| Nothing could be read and something failed | "Not connected" or "Offline" in the header, also over saved data. "Live" needs at least one ClickUp source that was read: the store is the server's own |
| The session ended | "Sign in again". Typed text stays on the device |
| The recording run stopped | A note in Settings and beside the services' waiting times |
| A write failed | It says so, nothing changes on screen, and the text is kept |

## 10. Quality

- Rules in section 6 are plain functions with unit tests written first. Cases that must exist: clock change, leave across
  a week and across a year, half a Ramadan week, a holiday week, overlapping requests, work on a day off, someone who met
  the week early, exactly 5 and 60 minutes, a book arriving on Thursday and on Friday, an overdue book on hold, blocked
  with an old action.
- Rule tests: each rule at its time, 44 and 46 minutes late, on a holiday, in both clock changes; someone who starts one
  minute before; waiting leave; an incomplete read; two runs at once; the daily and weekly limits; two people with one
  first name; a person without a form; every text in both forms with 1, 2, 3 and 11 days.
- Server tests: no session, an expired one, every wrong claim from Google, another account; a request from another origin; every write that
  must be refused; the same ID twice at once; a lost answer; more than 100 requests; one failing source.
- The recording run is measured on the free plan with real list sizes before anything is built on it.
- Screens: the prototype's checks are carried over at 390, 820 and 1440 wide, dark and light. Text contrast 4.5:1, touch
  targets 44px, full keyboard use.
- Tests never call ClickUp. Test data is invented.
- Before release: one real phone, Safari and Firefox, which the prototype never had.

## 11. Order of work

Each step ends with something that can be checked.

1. The recording run and its store, on a trial address behind the sign-in. First, because action history begins the day it
   runs, and because it answers the open questions in section 13.
2. Rules and their tests.
3. The named reads, then Today and the person panel, reading only.
4. Week, Leaves and Settings.
5. The three writes. The first real write of each kind is done with the owner present: the message goes to the owner,
   and the leave request is made for the owner and then cancelled.
6. Standing rules, each through its trial day with the lead.
7. The owner uses the trial address for a week beside the old site. Then the old site is replaced and the leftover
   files with old settings are removed from the main branch.

## 12. Calls made by the builder

Approved with the design (D-19, D-20), and still easy to change. What the owner will notice:

- Limits count working days, not calendar days.
- The one-day limit also applies to Revisions Required, Approved and Ready To Package. Audiobooks in production has none.
- Closing the page within the 5 seconds stops the send and asks again next time.
- Long lists are counted once a day instead of hourly.
- Prepared messages and the page-side rules need the page open.
- A rule's first working day goes to the lead only.
- The last data stays on the device until `Sign out`.

Inside the build:

- Approach C and the reading times in 5.3 and 5.4. Settings live on the server and are shared by all devices.
- Rules are written new instead of reusing the old ones.
- Messages stop at 2,000 characters. Books on hold are never stuck, even past their due date.

## 13. To check during step 1

None of these changes what the owner sees, except where a fallback is named.

1. The recording run fits 10 ms with real list sizes. Fallback: fewer services per run.
2. The key can use ClickUp's chat routes, which ClickUp still calls experimental. Fallback: the button copies the text
   and opens the chat.
3. ClickUp accepts status, assignee, dates, type and supervisor when a request is created. Fallback: the supervisor is
   set by a second call on the request just created.
4. Which request limit the ClickUp plan has, and whether one request returns everyone's running timers.
5. Signing in with Google from the app installed on a real phone.
6. Whether ClickUp notifies the lead about a message sent with the lead's own key. Fallback: the reminder shows on Today
   only.
7. The two server rules fit 10 ms and 50 requests with the real team. Fallback: one person per run.
