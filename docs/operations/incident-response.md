# Incident response

What an operator does when something goes wrong with Studienbuch: a personal-data breach, an
actively exploited vulnerability, or an outage. It covers the first hour, who is told by when, and
how to keep evidence without copying anything a student wrote.

Urbs UG runs Studienbuch for each school as its processor. The school is the controller and notifies
its supervisory authority without undue delay and, where feasible, within 72 hours, unless the
breach is unlikely to result in a risk (GDPR Art. 33(1)). Urbs must tell the
school first, without undue delay (Art. 33(2)), and the AVV sets that to at most 24 hours after
Urbs learns of the breach (AVV template § 7(1)). As the app's manufacturer, Urbs also reports
actively exploited vulnerabilities and severe incidents under the Cyber Resilience Act, whose
Art. 14 applies since 11 September 2026 (CRA Art. 71(2); whether Studienbuch falls under it is
Q3). Until Q3 is answered, the decider decides within the first hours whether to file, and the
record says why.

The examples name beta, which holds a school's data today. Production uses its own service name.
Placeholders in square brackets wait on the questions at the end of this page.

## The first hour

1. **Write down the time** you learned of it, how, and from whom or which alert. Every deadline
   below counts from that time. Open the [incident record](#the-incident-record) with it.
2. **Tell [the decider at Urbs UG, Q1]**, by [channel, Q1]. Every other write in this page needs
   their go, as every change to srv-2 does (AGENTS.md, "The four ways to hurt yourself"). Steps 1
   and 6 only add files to the incident folder and don't wait for that go (Q8).
3. **Decide which kind it is** ([What counts](#what-counts-as-an-incident)). One event can be all
   three. When unsure, treat it as a breach, and check the CRA too: both the school and the CRA's
   early warning have 24-hour clocks.
4. **Look before you act** ([What to check first](#what-to-check-first)). Read only. Note the
   revision beta runs and when it deployed.
5. **Contain it** with the decider's go ([Containing it](#containing-it)). The AVV asks for
   containment at once (§ 7(2)).
6. **Preserve evidence** before a retention clock deletes it
   ([Evidence](#evidence-without-plaintext)). The journal keeps 10 days, its copies 8.
7. **Start the reports** ([Who is told](#who-is-told-by-when)). Send what you know; the rest can
   follow (AVV § 7(1), CRA Art. 14(2) and 14(4)).

### The incident record

One file, `record.md`, in the incident's folder on srv-2, beside the evidence. Make the folder
first:

```sh
ssh srv-2 sudo -n install -d -m 0700 [incident folder, Q8]/<incident id>
```

The decider, and whoever at Urbs UG they name, read the record there (Q8). Its entries are times,
facts, effects and actions taken, the documentation Art. 33(5) asks of the controller and § 7(2)
of Urbs. Keep a record even when nobody is notified.

## What counts as an incident

| Kind                             | It is one when                                                                                                                                                                                                                                                                            | Source                            |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Personal-data breach             | A breach of security leads to the accidental or unlawful destruction, loss, alteration, unauthorised disclosure of, or access to, personal data                                                                                                                                           | GDPR Art. 4(12)                   |
| Actively exploited vulnerability | There is reliable evidence that a malicious actor has exploited a vulnerability in Studienbuch without permission of the system owner                                                                                                                                                     | CRA Art. 3(42), Art. 14(1)        |
| Severe incident                  | An incident negatively affects, or could negatively affect, the protection of the availability, authenticity, integrity or confidentiality of sensitive or important data or functions, or led or could lead to malicious code being planted or run in Studienbuch or on a user's systems | CRA Art. 3(44), Art. 14(3), 14(5) |
| Outage                           | Beta doesn't answer, refuses work it should accept, or loses data                                                                                                                                                                                                                         |                                   |

Examples:

- A breach: rows of one space reach a device that isn't a member. A backup or a dump leaves the
  hosts and their backup repositories. A deploy loses rows that devices had confirmed.
- Treated as a breach until the logs show nobody used it: a secret from
  `projects/studienbuch/<stage>/` appears in a log, a commit or a chat.
- An actively exploited vulnerability: logs or a report show that a malicious actor read another
  account's rows on beta. A vulnerability found in good faith and reported to Urbs is fixed and
  recorded, but isn't one (Art. 3(42) asks for a malicious actor). If the reporter saw someone
  else's data, it is still a breach (Art. 4(12)).
- An outage alone, with no data lost or exposed and no attacker, is fixed like any bug and recorded.
  Whether an availability-only incident is severe under Art. 14(5)(a) is Q6. Devices keep working
  offline and their outboxes wait, so an outage doesn't lose what students write.

### What a server-side breach can expose

The school needs this to describe the breach (Art. 33(3)(a)) and to decide whether students must
be told (Art. 34(3)(a) exempts data rendered unintelligible, such as by encryption).

- **Readable on the server:** email addresses of accounts that have one, course choices
  (`Enrollment`), who is in which space, activity times, padded sizes, school data (timetable,
  teachers, rooms, exams), and the import's stored WebUntis reads, which hold the upper school's
  own student timetables.
- **Ciphertext on the server:** grades, absences, homework, signatures, photos and display names.
  Only members' devices hold the keys. The exception: `keys scan-empty-prf` lists accounts whose
  passkey wrapper the server can open. Their sealed rows count as readable.
- **Credentials:** password hashes, passkeys' public keys, sessions, and the stage's secrets in
  fleet. `WEBUNTIS_PASSWORD` is the school's WebUntis account: if it leaks, the school must change
  it in WebUntis.

## Who is told, by when

| Who                                                                    | When                                                                                                                                                                                    | What                                                                            | Channel                                               | Source                       |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------- |
| [The decider at Urbs UG, Q1]                                           | At once                                                                                                                                                                                 | Everything you know                                                             | [Q1]                                                  | This page                    |
| Each school whose data is affected: the contact in its AVV's Anlage 3  | Without undue delay, at most 24 hours after Urbs learned of the breach                                                                                                                  | What Art. 33(3) lists, as far as known; the rest as it becomes known            | [Q2]                                                  | Art. 33(2), AVV § 7(1)       |
| The coordinating CSIRT and ENISA                                       | Early warning within 24 hours; notification within 72 hours; final report 14 days after a fix or mitigation is available (vulnerability) or one month after the notification (incident) | Art. 14(2) or 14(4), points (a) to (c)                                          | ENISA's single reporting platform, [the endpoint, Q3] | CRA Art. 14(1) to (4), 14(7) |
| The users affected                                                     | In a timely manner, after Urbs learns of an exploited vulnerability or severe incident                                                                                                  | The vulnerability or incident, and what users can do about it                   | [Q4]                                                  | CRA Art. 14(8)               |
| The supervisory authority, for data Urbs controls itself (the website) | Without undue delay and, where feasible, within 72 hours, with reasons if later; not if the breach is unlikely to result in a risk                                                      | What Art. 33(3) lists. If the risk is high, Urbs also tells the people affected | [The authority, Q5]                                   | Art. 33(1), 34(1)            |

The supervisory authority and the students hear about school data from the school, which is the
controller (Art. 33(1), Art. 34). Urbs helps the school with both (GDPR Art. 28(3)(f)) and doesn't
contact them for it, except as CRA Art. 14(8) requires (Q4).

Urbs's message to the school carries what the school's own notification needs, as far as known
(AVV § 7(1), Art. 33(3)):

- what happened, and the categories and approximate number of people (students, teachers) and records concerned;
- the likely consequences;
- what Urbs did and proposes to contain it and to soften its effects;
- who at Urbs answers questions: [Q1]. The school names its own contact point to its authority.

When one of Urbs's own processors reports a breach, count from its report until Q11 says
otherwise.

## What to check first

Read freely. Anything that writes needs the decider's go. Each console command below goes after
`ssh srv-2 sudo -n fleet console studienbuch-beta`.

| Question                                  | Where                                                                                                                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is beta up, and which revision runs?      | `ssh srv-2 sudo -n fleet status studienbuch-beta` (state, revision, recent deploys); `status` in the console (readiness)                                                                |
| What deployed, and when?                  | `calder runs studienbuch`; the merges on `main`                                                                                                                                         |
| What did the server log?                  | `ssh srv-2 sudo -n fleet logs studienbuch-beta --since '<time>' --until '<time>'`                                                                                                       |
| Which alerts fired?                       | Alertmanager on srv-1, which posts to the fleet's Telegram chat: `StudienbuchSyntheticJourneyFailing`, `EndpointProbeFailed`, `FailedSystemdUnits`, `BackupStale`, `RestoreDrillFailed` |
| Is the import healthy, or paused?         | `import status` in the console. It pauses itself after a refused password or two lost sessions in a row                                                                                 |
| Who can sign up at a school?              | `access avv show --school <id>`, `access code list --school <id>`                                                                                                                       |
| Can the server open some accounts' seals? | `keys scan-empty-prf` in the console                                                                                                                                                    |
| Is there a backup to restore?             | The weekly restore drill: `ssh srv-2 systemctl status studienbuch-restore-drill@fleet-studienbuch-beta`, and its journal                                                                |

Studienbuch's logs carry ids, tags and counts, never content (AGENTS.md, "Leaking plaintext").
A log line with a name, an address or a row's content in it is itself a breach: record it.

## Containing it

Each lever writes to production and needs the decider's go.

- **Take beta offline:** `ssh srv-2 sudo -n fleet stop studienbuch-beta`. It stops the server and
  removes its route. Devices keep working offline and their outboxes wait. The next stack run
  deploys it again, which every push to `main` starts, so hold merges until the decider says.
- **Ship a fix or a revert:** a pull request to `main`. Beta deploys from every green push to
  `main`, server first.
- **Stop the WebUntis import:** `import pause --by <incident id>`, then `import resume --by
  <incident id>` once it is safe.
- **Stop new sign-ups at a school:** `access code revoke --id <code id>` for each code that
  `access code list` shows.
- **Rotate a leaked secret:** replace it in fleet's SOPS under `projects/studienbuch/<stage>/`, and
  redeploy beta. A leaked WebUntis password is the school's to change.
- **End sessions:** no console command ends one account's sessions or all of them yet (Q7).

## Evidence without plaintext

Logs expire on their own: srv-2's journal after at most 10 days, VictoriaLogs and vitals' copies
of it after 8, backups after 35. The AVV lets Urbs keep logs longer to
investigate a concrete incident (§ 8(2)). So export what the incident needs before then:

```sh
ssh srv-2 "sudo -n fleet logs studienbuch-beta --since '<time>' --until '<time>' -o json \
  | sudo -n tee [incident folder, Q8]/<incident id>/journal.json >/dev/null"
```

The journal export covers VictoriaLogs and vitals, which copy it. Beta's route writes no Caddy
access log on srv-2 (`/var/log/caddy`, checked 11.12.2026), so the journal is the request record.

Also copy into the record the output of the checks you ran: `fleet status`, `calder runs`,
`import status`.

- Evidence stays on srv-2, in [the incident folder, Q8]. Never copy it to a laptop, a chat, an
  issue, a pull request or this repository.
- Never copy the database, a dump, a backup snapshot or a device's data as evidence. Answer a
  question about the database with a query that returns ids and counts, never `data` columns or
  email addresses, and only with the decider's go.
- Never stop or delay the retention timers. Export first, so the clocks can keep running for
  everyone else's data.
- When the incident closes, delete the exported logs and write the date into the record.

## Closing an incident

An incident closes when the cause is fixed on beta, the reports above are sent, and the record
holds the timeline, the facts, the effects and the actions taken (Art. 33(5)). Write what would
have caught it sooner as a follow-up, and fix the cause where the code allows.

## Open questions

These wait on the Urbs legal thread. Each answer replaces its placeholder above.

- **Q1.** Who at Urbs UG decides during an incident, who stands in when they can't be reached,
  how the operator reaches them, and which contact the message to a school names.
- **Q2.** The channel to a school's Anlage 3 contact: does Anlage 3 name one (email, phone,
  both), and is a phone call followed by writing enough?
- **Q3.** Is Studienbuch, app and server together, a product with digital elements Urbs makes
  available on the market (CRA Art. 3(1), 3(22))? If so: Urbs's main establishment for Art. 14(7),
  its CSIRT designated as coordinator, and an account on ENISA's single reporting platform made
  before it is needed.
- **Q4.** How Urbs informs affected users under CRA Art. 14(8) while the school decides about
  telling students under Art. 34: through the school, in the app, or both.
- **Q5.** Which supervisory authority Urbs reports to for the data it controls itself.
- **Q6.** Whether an outage with no data lost or exposed and no attacker counts as a severe
  incident under CRA Art. 14(5)(a).
- **Q7.** Whether ending sessions needs a console command before production, and what an
  operator does until then.
- **Q8.** Where the incident record and its evidence live on srv-2, readable by root only, and
  who may read them. A proposal: `/root/incidents/`. Writing there is an exception to AGENTS.md's
  rule that every write on srv-2 needs a go at the time; confirm it.
- **Q9.** Where reports of a vulnerability reach Urbs. Studienbuch has no `security.txt` or
  security contact yet.
- **Q10.** Whether this page also covers the legacy app at studienbuch.app, which is still in
  production. Its Caddy access logs on srv-2 keep 9 days.
- **Q11.** When a breach at one of Urbs's own processors starts Urbs's 24 hours: at the
  processor's report to Urbs, or earlier.
