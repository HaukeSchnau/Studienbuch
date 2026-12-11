# The school year's edges (M2.14, M5.18)

Design, 11.12.2026, from the brief `briefs/school-year-edges-design.md`. Main at d2205b54, with #250
(profile calendar), #206 (term change), #244 (Profil edit), #223 (Fehlzeiten), #227 (Abitur),
#233 (compaction), #234 (13 months) and #236 (encrypted ids) read as open PRs. The timeline page
beside this file draws section 1.

## The answer

- **The import reads the coming year as soon as WebUntis lists it.** A run reads the WebUntis year
  that holds today, else the first one that starts after today. With neither, it ends
  `BetweenYears`, which is no failure. It publishes nothing, and the Stand stays.
- **Year and Halbjahr rows carry WebUntis's own first and last school day.** The profile's
  calendar (#250) names the year and places the Halbjahr split. A guard fails the run when two
  WebUntis years would get one id, so no year reuses another's ids without an error.
- **Courses carry their school year in their key from 2027/28 on.** Today next year's `MA/12` group
  would inherit this year's course id, with its exams and its members.
- **The notebook keeps an encrypted copy of every Kurswahl** in a new table, `CourseHistory`. When a
  year's last school day is more than 28 days past, the server deletes that year's Kurswahlen, and
  the course memberships go with them in the same write. Grades, homework, Fehlzeiten and the
  Abitur projection read `CourseHistory`.
- **A student who leaves says so once.** The app stops asking for courses and keeps Noten, Abitur
  and Fehlzeiten as an archive. The account stays until they delete it or 13 months pass without
  use (#234).

## Questions for Hauke

1. **When do last year's Kurswahlen leave the server?**
   - **A (recommended): when the last school day is more than 28 days past**, on 05.08.2027, the
     same day the year's last lessons go under D113. The notice needs one number, and any device
     has four more weeks to write its `CourseHistory` entry.
   - B: the day after the last school day (08.07.2027).
   - C: after the legal end of the school year in Niedersachsen, 31.07. (NSchG § 28), so on 01.08.
2. **M5.18 says "unless a recorded reason keeps them". May I drop that clause?**
   - **A (recommended): drop it.** Nothing on the server needs an old Kurswahl once the notebook
     holds its encrypted copy. A legal hold (Art. 18) would be a manual operator step.
   - B: build a keep flag in the console that the job respects.
3. **What happens when a student says "Ich bin nicht mehr an der Schule"?**
   - **A (recommended): account, notebook and Schulzugang stay** until they delete the account or
     13 months pass without use. The app shows the archive with "Konto löschen" on it.
   - B: also end the Schulzugang, so the server stops sending the school's data. The notebook then
     has to carry its course and subject names itself, or old grades lose their names.
   - C: offer to delete the account at once.
4. **May students choose next year's courses in the summer holidays?**
   - **A (recommended): yes, from the day the school publishes the new year.** A card invites them
     and doesn't block the app. From the first school day the usual step asks whoever hasn't
     chosen.
   - B: only from the first school day, as the term change does today.

## 1. The year at IGS, step by step

Dates of 2026/27 come from WebUntis (the pinned corpus); Ferien from WebUntis's holiday list, and
the summer holidays and the first day of 2027/28 from Niedersachsen's published Ferien, because
WebUntis doesn't list them.

| When | What happens | Import | Server | App |
| --- | --- | --- | --- | --- |
| Until June 2027 | PRs A and B land, and B reaches phones by OTA | | | Every device writes each Kurswahl it holds into `CourseHistory` |
| 29.01.2027 (Fri) | Halbjahreszeugnisse; Zeugnisferien 01.02. to 02.02. | 2026-2's offerings were published from early January, when the window reached February | Memberships unchanged (M3.12 bounds them later) | At midnight on 01.02. #206 asks for the 2. Halbjahr's courses, from the 1. Halbjahr's |
| 22.03. to 03.04. | Osterferien | Closures from WebUntis, as today | | |
| April to June | Abitur for Jahrgang 13 | 13's lessons thin out as WebUntis plans them | | Jahrgang 13 enters Prüfungsergebnisse (M4.7); the projection reads Q1 to Q4 from grades and `CourseHistory` |
| 07.07. (Wed) | Last school day, Zeugnisse | The window ends with the year, as today | | The 2. Halbjahr ends; Zeugnisnoten can be entered later, dated up to 07.07. |
| 08.07. until WebUntis lists 2027/28 | Summer; WebUntis has no active year | Each run reads the year list (one request) and ends `BetweenYears` | The retention sweep removes past lessons day by day | No term holds today, so the timetable says "Ferien bis zum neuen Schuljahr", Noten shows the 2. Halbjahr, nothing asks |
| The day WebUntis lists 2027/28 (unknown; in 2026 not yet on 14.07.) | The school publishes the new year | The next nightly run reads its first 28 school days and publishes Schuljahr `2027`, Halbjahre `2027-1` and `2027-2`, classes `2027-11.1` to `2027-11.3`, new courses, offerings and lessons | | A card invites "Neues Schuljahr: Kurse wählen" with Jahrgang + 1 chosen; leavers answer "Ich bin nicht mehr an der Schule"; the new Jahrgang 11 signs up and chooses |
| 05.08. (Thu) | The last school day is more than 28 days past | | The year-end job deletes every 2026/27 Kurswahl; the 2026/27 course memberships end in the same write; the sweep removes the 07.07. lessons | Devices pull the deletions; Noten keeps every past Halbjahr from `CourseHistory` |
| 19.08. (Thu) | First school day of 2027/28 | Normal runs | | The 1. Halbjahr holds today; whoever hasn't chosen courses is asked; leavers aren't |
| Later | | | Leavers' accounts go 13 months after their last use (#234) | |

Week 2026-W53 (28.12.2026 to 03.01.2027) is M2.15's A/B question, not part of this design.

## 2. What WebUntis shows between years

From the pinned corpus (`capture-20261118-1946`, two WebUntis years read) and from webuntis-api's
live read-only pass on 14.07.2026 (`~/Code/webuntis-api/docs/research/webuntis/read-only-blind-spots-2026-07-14.md`).
No login for this design.

- **A WebUntis year runs from its first to its last school day.** The year list holds four years,
  and consecutive years leave gaps of 32, 42 and 42 days, which are the summer holidays. WebUntis's holiday
  list (52 entries over the four years) has no summer holidays in it.
- **Between years, WebUntis has no active year.** On 14.07.2026 `app/data` answered
  `currentSchoolYear: null`, the SPA sent no school-year header, the timetable read nothing, and
  the timegrid still answered with the latest grid. WebUntis refused an id guessed for 2026/27,
  so the new year wasn't listed 13 days into the summer. Nobody knows when WebUntis lists it. The
  design works whenever it does, including on the first school day.
- **WebUntis's year ids aren't consecutive** (four years, ids from 4 to 10), so the import can't
  derive anything from them.
- **Classes get new ids every year, and their names come back.** None of 2025/26's 44 class ids is in
  2026/27, and 43 of 2026/27's 45 class names were used in 2025/26. Course keys are built from
  class names, so next year's `11.1` produces this year's keys.
- **Teachers, subjects and rooms keep their ids across years** (125, 308 and 151, every one with
  the same short name), so both years share their rows, as they should.
- **Students keep their ids,** and their class assignments are dated within the year. Upper
  school, 2025/26 to 2026/27: 61 moved from 10 to 11 and 5 more joined 11; 49 moved from 11 to 12;
  59 from 12 to 13; 4 repeated 13; 33 left after 13, 7 after 11 and 2 after 12. Those who left
  after 13 stayed assigned to their class until the year's last day.

## 3. The import (M2.14)

### 3.1 Which year a run reads

`Plan.schoolYear` picks the listed year that holds today, else the earliest listed year that
starts after today. A run reads one year only. The window is the 28 days from the later of today
and that year's first day, cut at its last day.

- In the summer, once WebUntis lists 2027/28, the nightly run reads 19.08. to 15.09. and creates
  that year's courses and offerings. Daytime runs keep the lessons of known courses current, as
  during the year.
- A school whose WebUntis years touch (1 August to 31 July) never sees a gap; its runs switch
  years at midnight.
- This replaces the import design's plan to read two years in one nightly run
  (`m2-import-path.md`, "The school year's end"); that bullet needs rewriting.

### 3.2 Year and Halbjahr rows

`SchoolYear.dates` becomes WebUntis's first and last school day. Halbjahr 1 runs from the first
school day to the day before the calendar's second-half start, Halbjahr 2 from that day to the
last school day. #250's `SchoolYear.around(start, profile.calendar)` still names the year and the
halves, and the import clips them to WebUntis's dates.

So the summer belongs to no term, which is true, and the app's behaviour follows from one rule
(section 7). 2026's published terms move from 01.08. to 31.01. and 01.02. to 31.07., to 13.08.
to 31.01. and 01.02. to 07.07. No lesson, grade or Fehlzeit lies in the days they lose.

### 3.3 The guard

Every run checks the whole year list. Each WebUntis year must fall inside one year of the
profile's calendar, and no two in the same one. Otherwise the run fails with `CalendarMismatch`
and publishes nothing. IGS's four listed years pass. A second school whose WebUntis year starts
on 27 July under the default calendar fails with that tag instead of reusing last year's ids,
until its profile names its calendar (#250's case).

### 3.4 `BetweenYears`

When no listed year holds or follows today, the run stops after the year list and records the
outcome `BetweenYears`. It isn't `Incomplete`, because nothing failed. Nothing is published and
the Stand stays. An import-staleness alert, once there is one, counts it as healthy.

### 3.5 Course keys carry the year

`ImportIds.course(school, year, key)` keys a course by `<year>/<key>` from 2027/28 on. 2026/27's
courses keep their ids, because homework, grades and enrollments name them; that exception is one
comparison with a comment, and it goes away only if IGS's 2026 rows are ever republished (D114's
signing-day wipe would be the moment).

Today next year's `MA/12` group with the same teacher gets this year's course id. Its course
space would hold this year's past exams ("Past exams stay"), and the import's grouping would
treat last year's parallel groups as known. With the year in the key, a course lives in one
school year, and a Q-phase subject that runs through 12 and 13 is two courses, as it already is
because the class name changes from `12` to `13`.

### 3.6 What stays as it is

- Only the nightly run creates courses and offerings. If WebUntis lists the new year so late that
  the first nightly comes after the first school day, a follow-up lets the first run that sees a
  new year create them (section 9).
- `Plan.classes` already reads only the classes of the run's year, and lesson, offering, class,
  closure, exam and week-label ids are distinct per year already (section 4).
- The publish never removes courses, offerings, terms, classes or years, so past years' school
  rows stay for the grades and homework that name them.

## 4. Ids

| Row | Id | Next year | Change |
| --- | --- | --- | --- |
| `SchoolYear` | `around(first day, calendar)`, such as `2027` | own | guard (3.3) |
| `Term` | `2027-1`, `2027-2` | own | none |
| `SchoolClass` | `2027-11.1` | own | none; WebUntis's class ids change every year |
| `Course` | UUIDv5 of the key | **reuses this year's for the same key** | year in the key from 2027 (3.5) |
| `CourseOffering` | `<course>@<term>` | own | none |
| `Lesson` | UUIDv5 of course, date, start | own | none |
| `Exam` | `exam-<WebUntis id>` | own | none |
| `Closure` | UUIDv5 of WebUntis's holiday id | own | none |
| `WeekLabel` | ISO week | own | none |
| `Teacher`, `Room`, `Subject` | UUIDv5 of WebUntis's id | the same row | none; the ids are the same people, rooms and subjects |
| `Enrollment` | the term's id | own | none |

**A device offline from 01.07. to 10.09.2027** sees this:

- Until 07.07. its last lessons; then empty school days, which the app calls "Ferien bis zum
  neuen Schuljahr" because no term it holds contains today.
- Its `CourseHistory` entries were written months earlier, when it first held each Kurswahl.
- On 19.08. it still holds no 2027 term, so the timetable says the new school year hasn't reached
  this device and asks it to connect once. Noten shows the 2. Halbjahr.
- A Zeugnisnote entered offline in July goes up as a sealed grade on reconnect and is accepted;
  no Kurswahl is needed for that.
- On 10.09. it pushes, then pulls the deletion of its 2026/27 Kurswahlen and the end of those
  course memberships. It also pulls the 2027 year with its classes, courses and offerings, and
  the Kurswahl step asks for the 1. Halbjahr. Noten keeps 2026/27 from `CourseHistory`.
- A Kurswahl for a 2026 term written offline after the deletion gets applied and comes back. The
  next daily run of the job deletes it again. Its `CourseHistory` entry is only updated.

## 5. Memberships and retention (M5.18)

### 5.1 What goes when

| Data | Where | Goes | Rule |
| --- | --- | --- | --- |
| Past lessons with Vertretungen and Entfall | course spaces | more than 28 days after their day | D113, as today |
| Raw WebUntis reads | source store | after 35 days; the newest year lists stay | the notice, as today |
| **Kurswahl** (`Enrollment`, readable) | the notebook space | **when its year's last school day is more than 28 days past** | new, Q1 |
| **Course memberships** | the server, derived from the Kurswahl | in the same write as the Kurswahl | follows from the membership rule |
| Courses, offerings, terms, classes, years | the School space | while the school uses Studienbuch | school data, as the notice says |
| `CourseHistory`, grades, homework, Fehlzeiten, signatures, profile, Prüfungsfächer | the notebook, encrypted | when the student deletes them or the account, or 13 months without use | #234 |
| `enrollment.set` commands in the command log | the server | 90 days after the answer | #233 |
| All of the above in backups | backups | 35 days later | the notice |

### 5.2 `CourseHistory`, the notebook's copy of each Kurswahl

Noten lists a term only when the notebook has a Kurswahl for it (`Gradebook.terms`) and takes the
grading scale from that Kurswahl's grade level. The Abitur projection finds Q1 to Q4 the same
way. `Grade.record` and #223's `absence.record` refuse a course outside the term's Kurswahl. Delete
the readable Kurswahl without a copy and every past term disappears from Noten.

- **The table is encrypted, with one row per notebook** (#236's `onePerSpace`). Per term it holds
  the grade level, the class and the courses, the same fields as the Kurswahl. A row per term
  would show the server which terms the notebook had, after their Kurswahlen are gone.
- **One sealed mutator writes it.** `courseHistory.keep` sets one term's entry. One atom in the app
  runs it for every Kurswahl on the device whose entry is missing or different. That one rule
  covers a new Kurswahl, the server's `asOffered` updates, another device's choice and the
  rollout. The engine's base-version check merges two devices' writes, because the second
  replays its `keep` on the first's row.
- **One core function reads it.** `CourseHistory.taken(enrollments, history)` gives each term its
  Kurswahl while one exists, and its `CourseHistory` entry after. Gradebook, the Abitur
  projection, `Grade.record`, `absence.record`, `Homework.create` and #206's starting choice call
  it. Each of them runs on the device, so it may read an encrypted table.
- **The limit.** A notebook none of whose devices ran the new app between a Kurswahl and its
  deletion has no entry for it. Its grades stay, but Noten can't place that term. The writer is
  JavaScript only and ships by OTA months before 05.08.2027.

### 5.3 The year-end job

A daily job runs beside the retention sweep, once per school date from 09:00 like #234's sweep.
For each school it finds the years whose last school day is more than 28 days past (the same
`Retention.oldestKept` as lessons) and deletes every enrollment of their terms, one notebook at a
time, through `SyncWriter.write`. That call applies the membership rule in the transaction that
deletes the rows (`Membership.apply`), so each notebook's course memberships of that year go with
its Kurswahl, and devices pull both. The job is
idempotent, so a Kurswahl that an offline device brings back is gone the next day. It records its
counts or failure in a status row that the console shows.

The demo school runs it too. Its personas' seeded history moves into `CourseHistory`, sealed as
DemoNotebooks seals their grades, so the demo keeps its past terms after the job's first run.

### 5.4 Old clients

An app one release back has no `CourseHistory`. After the deletion it shows only the current
year's terms in Noten until OTA updates it. Nothing breaks, because the server deploys first and
every row change is additive or a deletion old clients already apply.

### 5.5 Notice sentences for the legal thread (draft; the notice stays unchanged)

The list of what the server receives:

> ~~Ihre Kurswahl, also welche Kurse Sie in welchem Halbjahr belegen~~
> Ihre Kurswahl im laufenden Schuljahr, also welche Kurse Sie in welchem Halbjahr belegen

After that list:

> Nur verschlüsselt erreichen uns: Noten und Unterschriften, Fehlzeiten mit Gründen,
> Hausaufgaben, Fotos, Ihr Profil im Studienbuch und welche Kurse Sie in vergangenen Halbjahren
> belegt haben.

In "5. Speicherdauer", after the sentence on past lessons:

> Ihre Kurswahl eines Schuljahres löschen wir, sobald dessen letzter Schultag mehr als 28 Tage
> zurückliegt; damit enden auch Ihre Zugänge zu den Kursen dieses Schuljahres. Die Geräte
> entfernen die Kurswahl beim nächsten Abgleich.

In "Konto und Schulzugang", for leavers (the 13-month part ships with #234):

> Verlassen Sie die Schule, bleiben Ihr Konto und Ihr Studienbuch bestehen, bis Sie das Konto
> löschen oder es 13 Monate lang nicht genutzt wurde.

AGENTS.md's privacy claim then names "course choices of the current school year".

## 6. Leavers

**A student who finishes Jahrgang 13** (33 of 37 in 2025/26) keeps:

- the account with its passkeys and Notfallkarte;
- the notebook, encrypted: grades of every Halbjahr, the Prüfungsergebnisse (M4.7), Prüfungsfächer,
  `CourseHistory`, Fehlzeiten, homework and profile;
- the Schulzugang, so course, subject and term names keep resolving (Q3).

On 05.08. they lose what every student loses at the year's end, the readable Kurswahl and the
course memberships.

The server never learns who left. Nothing from WebUntis maps to an account, and the access code
is anonymous. So the student says it. Once the new year reaches the device, the Kurswahl card and
the Kurswahl step offer "Ich bin nicht mehr an der Schule". It sets `left` in the encrypted `NotebookProfile`
(a new optional field). From then on nothing asks for courses, and the Übersicht shows "Schulzeit
beendet" with Noten, the Abitur projection, Fehlzeiten and "Konto löschen". The way back is
"Profil & Kurse bearbeiten" (#244), where choosing courses clears `left`. A student who leaves after 11
or 12 uses the same answer.

Without that answer, a leaver who opens the app on the first school day would sit at the Kurswahl
step and couldn't reach their own Abitur grades.

## 7. The app at the year change

The app works on the term that holds today. Between two terms, the Kurswahl works on the next
term once the device holds it, and Noten shows the last term that ended.

- **Between years, nothing blocks.** No term holds today, so the onboarding gate doesn't ask. The
  timetable says "Ferien bis zum neuen Schuljahr" after the last term ended. Once the device holds
  the next year's first term with its offerings, a card on the Übersicht invites the Kurswahl (Q4).
- **The first school day asks,** as #206 does at a Halbjahr. The gate asks whoever has no
  Kurswahl for the term that holds today.
- **The starting choice at a new year** is Jahrgang + 1, no class and no courses, because course
  ids are new and the class names belong to the old year. At the school's top grade level the
  step asks "Wiederholst du Jahrgang 13?" next to "Ich bin nicht mehr an der Schule". Repeaters
  (4 of 37 in Jahrgang 13 in 2025/26) change the Jahrgang back.
- **A new account between years** that has no term to choose for waits on a screen that says the
  new school year comes once the school publishes it.
- **A device that missed the new year** (no term holds today and the last one it holds has ended)
  says so on the timetable and asks to connect once.

## 8. The PR split

| | Bookmark | What | Depends on | Effort, reviews | Must land |
| --- | --- | --- | --- | --- | --- |
| A | `m2/year-edges` | Import (section 3): year choice, `BetweenYears`, WebUntis dates on year and terms, the guard, course keys with the year. Tests with a fake year list (gap with and without the coming year, touching years, a mismatch); `ImportRun` on PostgreSQL publishes the coming year's rows; pinned and synthetic evals unchanged | #250 | high, 3 | June 2027 |
| B | `m5/course-history` | Core and app (5.2): the table, `courseHistory.keep`, the app's atom, `CourseHistory.taken` in every reader, the demo seed, schema version, SQLite migration | #223, #227 if merged first; whichever merges second wires the other's reader | xhigh, 5 | as early as possible, so OTA reaches every phone |
| C | `m5/year-end` | Server (5.3): the year-end job, status row, console line; the notice sentences once the legal thread approves; AGENTS.md's privacy claim | A, B on phones, legal wording | xhigh, 5 | before 05.08.2027 |
| D | `m3/year-change` | App and core (sections 6, 7): the between-years state, the coming Kurswahl card, the new year's starting choice, `left` and the leaver's Übersicht, its way back. Legacy side by side for the year change (legacy copied last semester's courses silently) | #206, #244; #248 also changes `NotebookProfile.set` | high, 3 | June 2027 |

A and B touch disjoint files and can run in parallel now. C waits for both. D waits for #206 and
#244. After C, M3.12 shrinks to the Halbjahr bound and `enrollment.set` accepting any term.

## 9. Follow-ups

- If WebUntis hasn't listed 2027/28 by about 12.08.2027, let the first run that sees a new year
  create its courses and offerings, daytime or not. Watch the year list from July.
- Past years' offerings and classes stay on every device. Prune them when a device holds several
  years.
- If Q3 becomes B later, `CourseHistory` needs the course and subject names.
- Any future import-staleness alert counts `BetweenYears` as healthy.

## 10. Hit every surface

- **Platforms.** D's card, gate and leaver state run on iOS, Android and the web. B's atom runs
  wherever the app runs.
- **Apps.** The landing page's stand-ins show no Kurswahl or year change. The console gets C's
  status line.
- **Offline.** Section 4 walks through it. `courseHistory.keep` is a sealed local write.
- **Two devices.** `CourseHistory` merges by base version. `left` lives in the profile, which #248
  merges.
- **Table class.** `Enrollment` stays readable and the server deletes it. `CourseHistory` is
  encrypted and only devices write it. No mutator writes both.
- **Old clients.** Section 5.4 covers them. Term dates move but keep their shape.
- **Reverse states.** A leaver comes back through the Profil edit. A deleted Kurswahl can't come
  back, and its `CourseHistory` entry stays.
- **Docs.** The atlas gets the year-end job and `CourseHistory`; AGENTS.md's privacy claim,
  `m2-import-path.md`'s year-end bullet and `Course.ts`'s "can span school years" change too.
