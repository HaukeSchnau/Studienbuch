# Incident response

What an operator does when something goes wrong with Studienbuch: a personal-data breach, an
actively exploited vulnerability, or an outage. It covers the first hour, who is told by when, and
how to keep evidence without copying anything a student wrote.

Urbs UG runs Studienbuch for each school as its processor. The school is the controller and notifies
its supervisory authority without undue delay and, where feasible, within 72 hours, unless the
breach is unlikely to result in a risk (GDPR Art. 33(1)). Urbs must tell the school without undue
delay (Art. 33(2), AVV Ziffer 6). The AVV sets no number of hours. Urbs aims for 24 hours after it
learns of the breach. As the app's manufacturer, Urbs also reports
actively exploited vulnerabilities and severe incidents under the Cyber Resilience Act, whose
Art. 14 applies since 11 September 2026 (CRA Art. 71(2)). Studienbuch is not on the market while
only testers use it. Treat it as in scope from the first access code a pupil uses, which makes it
available in the course of a commercial activity, paid or free (CRA Art. 3(22)). The rest of the CRA applies only from 11 December 2027
(Art. 71(2)), but Art. 14 covers products placed on the market before then too (Art. 69(3)).

The examples name beta, which holds a school's data today. Production uses its own service name.
The legacy app has [its own section](#the-legacy-app). Urbs UG's internal incident runbook, which
is private, holds the contacts and the message templates this page refers to.

## The first hour

1. **Write down the time** you learned of it, how, and from whom or which alert. Every deadline
   below counts from that time. Put it in your message to the Geschäftsführer
   (step 2), and open the [incident record](#the-incident-record) with it. If srv-2 may be
   compromised or is down, open the record on srv-1.
2. **Tell the Geschäftsführer of Urbs UG**, who decides. Urbs has no deputy. No notice goes to a
   school without the Geschäftsführer, however long it takes (decided on 24 December 2026). Nobody
   can approve one in their place. Send a message in a T3 thread, which pushes to their phone, and
   post in the fleet's Telegram alert chat. If there is no answer, keep trying and note each attempt. The clocks still run, and a late notice still goes
   once they approve it, with its reasons (as Art. 33(1) asks of a late notification). Every write in this page
   needs the Geschäftsführer's go, as every change to srv-2 does (AGENTS.md, "The four ways to
   hurt yourself"). The incident's folder is the one exception on this page: create it and write the record and
   the evidence into it without a go.
3. **Send the record to the Urbs legal thread** as soon as it is open, with the incident id and the
   time from step 1, and again right after each larger entry
   ([what goes into the message](#the-record-goes-to-the-legal-thread)). The opening matters most,
   because the reporting periods run from that time.
4. **Decide which kind it is** ([What counts](#what-counts-as-an-incident)). One event can be all
   three. When unsure, treat it as a breach, and check the CRA too: the CRA's early warning has a
   24-hour clock, and Urbs aims for the same with the school.
5. **Look before you act** ([What to check first](#what-to-check-first)). Read only. Note the
   revision beta runs and when it deployed.
6. **Contain it** with the Geschäftsführer's go ([Containing it](#containing-it)). The AVV asks for
   containment at once (Anlage 1 Nr. 11).
7. **Preserve evidence** before a retention clock deletes it
   ([Evidence](#evidence-without-plaintext)). The journal keeps 9 to 10 days, its copy 8. Write the
   SHA-256 sums into the record and send them to the legal thread.
8. **Start the reports** ([Who is told](#who-is-told-by-when)). Send what you know; the rest can
   follow (AVV Ziffer 6, CRA Art. 14(2) and 14(4)).

### The incident record

One file, `record.md`, in the incident's folder on srv-2, beside the evidence. Make the folder
first:

```sh
ssh srv-2 sudo -n install -d -m 0700 /root/incidents/<incident id>
```

The Geschäftsführer of Urbs UG reads the record there. Its entries are times,
facts, effects and actions taken, the documentation GDPR Art. 33(5) asks for. Keep a record even
when nobody is notified.

If srv-2 may be compromised or is down, keep the record on srv-1 from the start, in the same folder
there, beside the second copy of the [evidence](#evidence-without-plaintext). The legal thread's own
repository is on srv-2 too. If the suspicion comes later, copy `record.md` to srv-1 once and go on
only there:

```sh
ssh srv-1 "sudo -n install -d -m 0700 /root/incidents/<incident id>"
ssh srv-2 "sudo -n cat /root/incidents/<incident id>/record.md" \
  | ssh srv-1 "sudo -n tee /root/incidents/<incident id>/record.md >/dev/null"
```

### The record goes to the legal thread

The folder has no backup, so the record's lasting copy is the one in Urbs UG's internal incident log.
The Urbs legal thread writes it there from your messages, and the nightly backup takes that log. Send
the thread the record:

- when you open it;
- right after each larger entry;
- complete, before the incident closes.

The message holds times, facts, effects, actions, numbers and the SHA-256 sums, and of a receipt its
time, channel and reference number. It never holds an account id, a name, an address or an IP
address. What needs an id stays in the folder. While srv-2 is down the thread can't answer, so send
what it missed once srv-2 is back.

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
- An outage whose cause is a fault, such as a bug, a provider's outage or a bad deploy, and that
  lost or exposed no data, is fixed like any bug and recorded. On Urbs UG's reading it is not a
  severe incident, because it doesn't affect Studienbuch's ability to protect data or functions
  (Art. 14(5)). No ENISA or Commission example settles this. If the cause is unknown or touches
  security (an attack, overload from outside, a compromised component), treat it as possibly
  severe and decide within 24 hours. When in doubt, report. Either way, the record says why.
  Devices keep working offline and their outboxes wait, so an outage doesn't lose what students
  write.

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

| Who                                                                                                                  | When                                                                                                                                                                                    | What                                                                                                                                  | Channel                                                                                                                                            | Source                                                     |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The Geschäftsführer of Urbs UG                                                                                       | At once                                                                                                                                                                                 | Everything you know                                                                                                                   | A T3 thread message and the fleet's Telegram alert chat                                                                                            | This page                                                  |
| Each school whose data is affected: the contact and the data protection officer in its AVV's Anlage 3                | Without undue delay. Urbs aims for 24 hours after it learned of the breach.                                                                                                             | What Art. 33(3) lists, as far as known; the rest as it becomes known                                                                  | Email to both, which records the time, and a call to the contact at the same moment. A call alone isn't enough. Template B of the internal runbook | Art. 33(2), AVV Ziffer 6                                   |
| CERT-Bund at the BSI, Germany's CSIRT designated as coordinator (Urbs's main establishment is in Hamburg), and ENISA | Early warning within 24 hours; notification within 72 hours; final report 14 days after a fix or mitigation is available (vulnerability) or one month after the notification (incident) | Art. 14(2) or 14(4), points (a) to (c). Template D of the internal runbook                                                            | ENISA's single reporting platform, <https://portal.cra-srp.enisa.europa.eu/>, with an EU Login. If it is down: certbund@bsi.bund.de                | CRA Art. 14(1) to (4), 14(7); BSIG § 5(3) sentence 2 no. 6 |
| The users affected                                                                                                   | In a timely manner, after the school has been told, unless waiting raises the risk to users                                                                                             | The vulnerability or incident, and what users can do about it. Not whose data it touched: that is the school's decision under Art. 34 | In the app: a banner and the release notes                                                                                                         | CRA Art. 14(8)                                             |
| The HmbBfDI, for data Urbs controls itself (the website)                                                             | Without undue delay and, where feasible, within 72 hours, with reasons if later; not if the breach is unlikely to result in a risk                                                      | What Art. 33(3) lists. If the risk is high, Urbs also tells the people affected                                                       | Its form at <https://datenschutz-hamburg.de/service-information/datenpanne-melden>. The form's PDF summary is the receipt                          | Art. 33(1), 34(1)                                          |

Anlage 3 also holds the Geschäftsführer's mobile number, for the school only. It never goes into a
repository or a thread.

The supervisory authority and the students hear about school data from the school, which is the
controller (Art. 33(1), Art. 34). Urbs helps the school with both (GDPR Art. 28(3)(f)) and doesn't
contact them for it, except for the in-app notice CRA Art. 14(8) requires.

Urbs's message to the school carries what the school's own notification needs, as far as known
(AVV Ziffer 6, Art. 33(3)):

- what happened, and the categories and approximate number of people (students, teachers) and records concerned;
- the likely consequences;
- what Urbs did and proposes to contain it and to soften its effects;
- who at Urbs answers questions: the Geschäftsführer of Urbs UG, at Urbs's business address. The
  school names its own contact point to its authority.

When one of Urbs's own processors has a breach, count from the processor's report, or earlier if
Urbs learns of it another way, such as a status page, the news or a mail naming the breach: the
clock starts once Urbs knows with reasonable certainty that Studienbuch's data was affected (EDPB
Guidelines 9/2022).

Vulnerability reports reach Urbs through `/.well-known/security.txt`, with `Contact:
mailto:info@urbs.one`, `Preferred-Languages: de, en` and an `Expires` date. The server serves it on
every origin, beta.studienbuch.app included (`apps/server/src/routes/WellKnown.ts`, whose test fails
30 days before it expires). The legacy studienbuch.app doesn't serve one yet; that waits for the
Geschäftsführer's decision. Urbs reads that mailbox weekly, which is too slow for an exploited flaw,
so Urbs plans an alias that pushes to the Geschäftsführer's phone. The clocks start when Urbs learns of a
report, not when someone sends it.

## What to check first

Read freely. Anything that writes needs the Geschäftsführer's go. Each console command below goes after
`ssh srv-2 sudo -n fleet console studienbuch-beta`.

| Question                                  | Where                                                                                                                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is beta up, and which revision runs?      | `ssh srv-2 sudo -n fleet status studienbuch-beta` (state, revision, recent deploys); `status` in the console (readiness)                                                                                        |
| What deployed, and when?                  | `calder runs studienbuch`; the merges on `main`                                                                                                                                                                 |
| What did the server log?                  | `ssh srv-2 sudo -n fleet logs studienbuch-beta --since '<time>' --until '<time>'`                                                                                                                               |
| Which alerts fired?                       | Alertmanager on srv-1, which posts to the fleet's Telegram chat: `StudienbuchSyntheticJourneyFailing`, `EndpointProbeFailed`, `FailedSystemdUnits`, `BackupStale`, `RestoreDrillFailed`                         |
| Is the import healthy, or paused?         | `import status` in the console. It pauses itself after a refused password or two lost sessions in a row                                                                                                         |
| Who can sign up at a school?              | `access avv show --school <id>`, `access code list --school <id>`                                                                                                                                               |
| What state is one account in?             | `accounts show --account <id>`. With only an address, pipe it in, since the command line lands in srv-2's journal: `echo <address> \| ssh srv-2 sudo -n fleet console studienbuch-beta accounts show --email -` |
| Can the server open some accounts' seals? | `keys scan-empty-prf` in the console                                                                                                                                                                            |
| Is there a backup to restore?             | The weekly restore drill: `ssh srv-2 systemctl status studienbuch-restore-drill@fleet-studienbuch-beta`, and its journal                                                                                        |

**When backups keep failing** (the legal thread's step, 12.12.2026): fleet forgets each of
Studienbuch's snapshots 30 days after it was made, also while new backups fail, so after 30 nights
without one no backup is left. `BackupStale` fires 36 hours after the last success. Once backups
have failed for three weeks, make a fresh dump and back it up by hand before the last snapshot ages
out:

```sh
ssh srv-2 sudo -n systemctl start storage-maintenance-restic-backups-studienbuch
ssh srv-2 sudo -n restic-studienbuch --no-lock snapshots --latest 1
```

The first command starts the backup through the storage coordinator, which runs `fleet-dump` first
and refuses a dump that run didn't write; started directly, systemd skips the backup job. The second
must list a snapshot from today. This writes on srv-2, so it needs the Geschäftsführer's go at the
time (AGENTS.md, "The four ways to hurt yourself", rule 4). If the backup fails again, stop and ask
the Geschäftsführer: a dump copied anywhere else is a copy the privacy notice doesn't name.

**To restore a backup,** follow [restore.md](restore.md).

**Before reopening after a restore:** a restore takes back key renewals and device removals made
after the backup until a device that saw them reconnects and sends them again (ADR 0046). Until
then the removed device is signed in again and can read, add and delete entries. Tell students who
removed a device since the backup to open the app on a device they kept.

For 35 days no key renewal happens on its own. When one is due, the app holds the student's new
entries on the device and asks them to confirm their devices under "Geräte und Schlüssel". Signing
out makes none due. Removing a device renews at once, and a changed password or a new Notfallkarte
waits for that confirmation. A failover or a move to another PostgreSQL cluster changes the restore
epoch too, and starts the same 35 days.

No device can bring back the rest. If the database from before the restore still exists, list
the affected accounts before reopening:

- after a restore to a backup older than 35 days: accounts whose newest `account_key.generation` is
  higher there
- after any restore: accounts with a restored `auth_session` whose token's SHA-256 is in
  `deleted_session` there with the reason `deviceRemoved`, since a removal can come before its key
  renewal, and then no device can send it again

Tell those students to remove the device again from another device. A device the restore left on
another key chain says that its notebook doesn't match the account. The student then reinstalls the
app there (web: clear the site's data) and unlocks with the Notfallkarte or a passkey. Entries that
device hadn't sent are lost.

**Accounts made since the backup are gone, and their entries are only on the students' devices.** That
includes an address confirmed after the backup. On an enrolment day it can be a whole class. The app
doesn't say so yet: it reports the device as signed out and promises that signing in brings everything
back. But the server refuses the sign-in as for a wrong password or an unknown passkey, the device
refuses a new sign-up because it still holds the old account, and **signing out deletes the only copy.**
So the school has to hear it before the server opens, with the notice of the restore:

1. **Who is affected.** If the database from before the restore still exists, run
   `select school_id, account_id from school_access` in it and in the restored one. Each row that only the
   old one has is an affected student. The ids in `auth_user` don't show them all: somebody who signed up
   before the backup and confirmed the address after it is in both. Without the old database it's every
   student who finished signing up after the time of the backup.
2. **What the students do, in this order.** Don't sign out and don't delete the app. Save the entries
   first: Profil, "Einträge sichern", which works without a connection. Then sign out, sign up again
   with the school's access code, and type the entries in from the PDF. The old Notfallkarte and
   passkey no longer open anything. On a public computer there is no PDF, so they copy the entries by
   hand while the window is open.
3. **Which access code.** Compare `access code list --school <id>` with `access_code` in the old
   database.
   - A code from before the backup has these students' uses back and takes them again, unless it
     expired meanwhile.
   - A code from after the backup is gone. Make another with `access code create` for as many uses,
     and the school hands it out.
   - A code revoked after the backup works again. Revoke it again before the server opens.

A student who has signed out already may still have the entries on another device of that account.

**A student writes that only another device could confirm, and they no longer have it.** After a
known restore, such a mail is no suspected incident. The other device wrote something after the
restore and holds the only key to it, so no device of the account can renew the key any more, and
new entries stay on the device that wrote them.

1. Ask whether the other device still starts. Opening Studienbuch there once, online, and confirming
   the devices is enough, and everything arrives.
2. If it's gone, tell the student to save their entries first: Profil, "Einträge sichern". The PDF
   holds everything the device shows, the waiting entries included.
3. Never suggest signing out or reinstalling. Both delete the waiting entries, and the notebook stays
   as stuck on the new install.

The operator can't repair such a notebook: no console command makes or replaces a notebook key, and
removing the lost device doesn't bring its key back. What is left is a new account, with the entries
typed in from the PDF.

**Deletions after a restore:** `prepare` repeats every deleted account, email address and ended school by
itself before the server opens ([ADR 0059](../adr/0059-a-deletion-survives-a-restore.md)). When it can't be sure of them all, the
server stays closed, and [restore.md](restore.md#when-deletions-werent-repeated) says what to do. An address stays when nothing else signs in, or when the Notfallkarte signs in nowhere, and the log counts it as `addressesKept`. Tell the legal thread which days
are lost when the backup is more than 7 days old, or when deletions couldn't be repeated.

Devices send what they changed in the last 7 days again, removals with their original date. An older
one, or one from a phone that never comes back, is lost: the entry or photo is back until the student
removes it again.

**Photos** need no step of their own ([ADR 0058](../adr/0058-photos-sync-as-encrypted-blobs.md)). The
bucket isn't restored, the server keeps a removed photo's file for 32 days, longer than any backup lives,
and the daily cleanup collects files the restored database doesn't know. A repeated deletion keeps its
photos' time. An account deleted again by hand starts its photos' 32 days over.

Studienbuch's logs carry ids, tags and counts, never content (AGENTS.md, "Leaking plaintext").
A log line with a name, an address or a row's content in it is itself a breach: record it.

## Containing it

Each lever writes to production and needs the Geschäftsführer's go.

- **Take beta offline:** `ssh srv-2 sudo -n fleet stop studienbuch-beta`. It stops the server and
  removes its route. Devices keep working offline and their outboxes wait. The next stack run
  deploys it again, which every push to `main` starts, so hold merges until the Geschäftsführer says.
- **Keep a backup through a backup outage:** fix the cause, and after three weeks without a backup
  follow "When backups keep failing" in [What to check first](#what-to-check-first).
- **Ship a fix or a revert:** a pull request to `main`. Beta deploys from every green push to
  `main`, server first. Once a released app writes photos, never go back to a server from before
  them ([ADR 0058](../adr/0058-photos-sync-as-encrypted-blobs.md)): it drops what keeps their files.
- **Stop the WebUntis import:** `import pause --by <incident id>`, then `import resume --by
  <incident id>` once it is safe.
- **Stop new sign-ups at a school:** `access code revoke --id <code id>` for each code that
  `access code list` shows.
- **A school leaves:** no lever for an incident, because it needs the school's instruction in
  Textform. [school-exit.md](school-exit.md) records the exit, which stops the school's codes at
  once, and deletes everything that names the school on its day. A restore within 35 days of a
  deletion brings the school back; school-exit.md's "After the deletion day" deletes it again.
- **Rotate a leaked secret:** replace it in fleet's SOPS under `projects/studienbuch/<stage>/`,
  run `just sync-secrets`, merge the fleet pull request, and redeploy beta. srv-2 reads a SOPS
  change only once that pull request is merged. A leaked WebUntis password is the school's to
  change.
- **Before `accounts remove`, `accounts lock` and `sessions end --account`, count the students without
  a Notfallkarte.** Each of the three can leave such a student with one device as the only way into
  their notebook: the key renewal that follows leaves out every passkey (ADR 0043). The one the
  student signs in with on the renewing device gets a new link with the renewal, and each other one
  opens the notebook again once it is used on a device that opens it.
  - **Count first.** Run `accounts show --account <id>` for each account you mean to contain, count
    those whose "card" line says "none" or "doesn't open the notebook", and give the Geschäftsführer
    that number with the request for their go. Count an account too when "unconfirmed" on that line
    equals the number of cards under "listed": the student may not have that card's code. No command
    counts them across accounts yet.
  - **What such a student has left.** After a lock or `sessions end --account`, whoever signs in with
    the passkey keeps it as a way in, also with no device left, unless the app stops before the
    renewal or renews more than ten minutes after the sign-in. Whoever signs in with the password
    has only that device, if it kept its copy; without one, the notebook stays locked until the
    passkey is used. Another device that kept its copy shows its own entries, and what the student
    writes there waits on it. After `accounts remove`, the device that stays signed in opens the
    notebook, and a new one only once the passkey was used on the first. Once the last way in is
    lost, nobody can open the notebook, Studienbuch included.
  - **What saves the notebook.** Tell each of them, via the school, to sign in with the passkey and not
    with the password if they are signed out, and then, also after `accounts remove`, to open "Geräte
    und Schlüssel" on the device that opens the notebook. If it doesn't say "Abgesichert", they make a
    Notfallkarte there or use the passkey there once, and must not sign out there before.
  - `sessions end --school` and `--all` renew no key and cut off no passkey.
- **Contain one account** whose phone was stolen, or whose password, passkey or Notfallkarte someone
  else may hold. The student reports it through the school. Only the student can tell their ways
  in from the thief's, and only a device with the key can renew it, so the console holds the
  account shut to everyone but the student until the student's device has renewed. In this order:
  1. `accounts show --account <id>`: go through its sessions, passkeys and card with the student,
     via the school. No card, or only unconfirmed ones, needs the count above first.
  2. If the student names the lost device, remove it (below). After step 3 nothing is left to name.
  3. Lock the account (below). Every session ends, and the key renewal is due.
  4. For a leaked password, the student resets it by email code now. For a synced passkey, they
     remove the phone from their Apple or Google account.
  5. Unlock for the one way only the student holds (below). The student signs in that way, and
     their device renews.
  6. The student checks "Geräte und Schlüssel", removes what they don't recognise, and makes a new
     Notfallkarte if the old one may be copied. Once `accounts show` prints a higher generation
     and no renewal due, unlock fully.
- **Remove a lost device** the student names: `accounts remove --account <id> --session <id>`, with
  `--session` once for each device, first without `--confirm`, then with it. Match the device to
  `accounts show`'s sessions by what the student reads under "Geräte": the sign-in to the minute in
  German time ("angemeldet am 12.12.2026 um 10:13", the console's `signed in` before the ISO time)
  and the name. A browser carries the same name on both sides ("Chrome auf Linux"), except that the
  console can't tell an iPad from a Mac and prints "Safari auf macOS oder iPad". A phone's name is
  encrypted, so the console prints the app only as "App auf iOS" or "App" where "Geräte" says
  "iPhone" or "Google Pixel 8"; match those by the time alone.
  - Each named device signs out within seconds, wipes its entries and unsent changes when it
    connects again within 13 months, and says it was removed from the account, as after a removal under "Geräte und
    Schlüssel". The key renewal becomes due, and the first of the student's other devices with the
    key renews it. No passkey opens the new key until it is used again there (ADR 0043).
  - It removes sessions only. Passkeys and the Notfallkarte stay, and the student removes them in
    the app (ADR 0043).
  - A lock or `sessions end --account` ends every session, and an ended device can't be removed
    remotely. So remove first, then lock.
- **End sessions:** `sessions end --account <id>`, `--school <id>` or `--all`, exactly one of them
  (AVV Anlage 1 Nr. 11, GDPR Art. 32). Without `--confirm` it only counts and ends nothing; run it again with
  `--confirm` to end them. It prints ids and counts only, and it also counts accounts that can sign
  in again only with their Notfallkarte.
  - Open sync connections close within seconds, or within 6 minutes while the server reconnects
    to the database. Each device keeps its entries and its outbox, says its sign-in expired, and
    sends what waited after the next sign-in. Taking beta offline only blocks sessions while it is
    down.
  - `--account` also makes the account's key renewal due, since an ended device may hold the key
    (ADR 0047). The first of its devices that signs in again and holds the key renews it. That
    renewal leaves out the ended devices and every passkey. One that signed in on the renewing device
    gets a new link with the renewal, each other one at its next use on a device with the key. Until
    the renewal the account's encrypted changes wait. Afterwards each other device unlocks once with
    the Notfallkarte, or with a passkey once it linked again. `accounts show` prints "renewal due
    (drops passkey links)" until it ran.
  - An account without a Notfallkarte then has only the renewing device as its way back, unless the
    student signed in there with their passkey. The warning above says how to count these accounts
    first, and what saves the notebook.
  - `--school` and `--all` leave keys alone: a leaked token carries no key.
  - It ends nothing else: accounts, passkeys and passwords stay, so a leaked password signs in
    again, and whoever signs in first with the key renews it. When credentials leaked, lock the
    account instead.
  - A device whose session was ended drops out of "Geräte" until it signs in again. Meanwhile it
    can't be removed remotely, and a later "Konto löschen" doesn't wipe it, as after a password
    reset. Wipes that were already pending still happen.
- **Lock an account** whose password, passkey or Notfallkarte someone else may hold:
  `accounts lock --account <id> --reason <incident id>`, first without `--confirm`, which only
  counts, then with it. It ends the account's sessions and makes its key renewal due as
  `sessions end --account` does, and every way in (password, passkey, Notfallkarte, an email code)
  refuses until `accounts unlock --account <id> --confirm`. `accounts locked` lists the locks, each
  with the day the 13-month sweep deletes its account and the day a leaving school's exit takes it
  or its part there.
  - A lock made before ADR 0047 made no renewal due. If `accounts show` prints "no renewal due"
    for a locked account, run `accounts lock` again: it makes the renewal due.
  - The app tells the student to turn to their school, so tell the school's contact in its AVV's
    Anlage 3 that you locked the account, by the channel [Who is told](#who-is-told-by-when) names.
  - Each device keeps its entries and its outbox and says the account is locked when it signs in.
    After the unlock it signs in and sends what waited.
  - A reset by email code stays open, so the student can replace a leaked password before the
    unlock. A plain unlock lets every way in back, a copied passkey or Notfallkarte too, and the
    first device that signs in with the key renews it. When that is the thief's, the thief holds
    the new key. So unlock for one way in first.
  - **Unlock for one way in:** `accounts unlock --account <id> --only <way> --confirm`, with a way
    only the student holds. Every other way still gets the locked message.
    - `card` when only the phone was stolen and no photo or file of the card was on it. A card
      signs in only for an account without an address (`accounts show`: "address none" and "card
      signs in").
    - `passkey:<id>`, with an id `accounts show` lists, for a passkey on a device or security key
      the thief never had. A synced passkey (iCloud, Google) may sit on the stolen phone too.
    - `password` once the student has reset it by email code, and only when no lost device can
      still read their mail: a reset stays open during the lock, so whoever reads the code sets a
      password and signs in that way.

    The command refuses a way the account can't sign in with. The student's device signs in that
    way, sends its key again and renews it, leaving out the removed and ended devices and every
    passkey link; each of the student's passkeys links itself again at its next use. A new password set from that session keeps it signed in. `accounts
    show` and `accounts locked` print "only <way>" on the lock. Once the student has checked
    "Geräte und Schlüssel" and `accounts show` prints a higher generation and no renewal due,
    `accounts unlock --account <id> --confirm` lets every way back. `accounts lock` again refuses
    every way, the admitted one too. To admit another way instead, run `accounts lock` first, which
    ends the sessions the earlier way made, then `accounts unlock --only` with the new way.

  - If the thief holds every way the student holds, such as a copied card on an account without an
    address and no passkey elsewhere, nothing tells the two apart, and containment ends at the lock.
  - A restore to a backup from before the lock takes back the lock, the removals and the renewal
    due, and brings back the sessions they ended. After a restore, run the incident's
    `accounts remove`, `accounts lock`, `accounts unlock --only` and `sessions end` commands again
    from the incident record.
  - A full lock holds the 13-month deletion of an inactive account while it stands, and an unlock
    leaves at least 30 days. It doesn't hold a school's exit, and pending device wipes still
    happen. Devices the lock signed out wipe themselves only if the account is deleted within 90
    days of the lock (ADR 0049). `accounts locked` and `accounts show` print both days.
- **Delete a student's data on their school's instruction**, for a student who can't use "Konto
  löschen" because they can't sign in, as during a lock: `accounts delete --account <id> --school
  <instructing school> --instruction <reference> --by <you>`, first without `--confirm`, which
  prints what it would delete and what to match against the instruction, then with it. [An Art. 17
  request through the school](#an-art-17-request-through-the-school) says what to check first.
  - Each school is the controller of its own part only (Urbs legal thread, 12.12.2026). The command
    deletes the account's access, memberships and notebook at the instructing school, also while
    the account is locked. It refuses a school the account isn't at, and a demo account.
  - If no other school keeps the account, it deletes the whole account as "Konto löschen" does.
    Its live sessions end within seconds, and each of those devices wipes its entries and unsent
    changes when it connects again within 13 months. Devices that a lock or `sessions end
    --account` signed out in the last 90 days do the same when the app next starts or comes back
    on screen online; ones signed out earlier keep their copy (ADR 0049). Devices that a new password,
    a new Notfallkarte or `sessions end --school` signed out keep their copy, as after "Konto
    löschen".
  - If another school keeps the account, the account stays with its other notebooks. Its devices
    drop the instructing school's notebook at their next sync, those online within seconds. A
    device that shows the deleted notebook moves to another school's. Devices signed out before
    keep their copy until they sign in again.
  - `instructed_deletion` keeps the reference, the school, the time and `--by`, not the account,
    which the school's instruction names. The record outlives the school's exit, and the
    Löschbestätigung names it. The hourly `retention` job deletes it on 1 January of the seventh
    year after the deletion, by Germany's calendar.
  - After a restore to a backup from before the deletion, `prepare` repeats it. The record of the
    instruction is gone then, and the filed instruction is the proof.
- **Rotate `AUTH_SECRET`** only when the secret itself may have leaked. It ends every session,
  because every bearer token carries its signature: each device signs in again, and codes already
  mailed stop working. The old secret keeps two jobs for 90 days: it still tells a device whose
  account was deleted, or that a student removed, to wipe itself when it comes back, and the server
  still accepts the receipts it signed for key renewals with it (ADR 0046). A second rotation within
  those 90 days ends the first secret's receipts, since the server knows one previous secret. Rotate
  in this order, so
  that no deploy runs the new secret without the old one, and none names a SOPS key that doesn't
  exist yet:
  1. In fleet's SOPS under `projects/studienbuch/<stage>/`, add `auth-secret-previous` with the
     current secret. Run `just sync-secrets` and merge the fleet pull request.
  2. In a pull request, set the stage's `previousAuthSecretUntil` in `deploy/environments.ts` to
     the day 90 days after the rotation, as `YYYY-MM-DD`, and merge it. 90 days is how long an old
     session stays listed in "Geräte", where a student can still remove it.
  3. Put a new secret of at least 32 bytes in `auth-secret`, run `just sync-secrets`, merge the
     fleet pull request, and redeploy beta.
  4. After that day, remove `previousAuthSecretUntil` in a pull request, then the SOPS key: run
     `just sync-secrets` and merge the fleet pull request.

  Before rotating, weigh what it breaks:
  - A device whose account was deleted, or that a student removed before the rotation or in
    "Geräte" after it, wipes itself if it comes back before `previousAuthSecretUntil` begins
    (UTC). After that it keeps its data, even one removed long before. Rotating without steps 1
    and 2 leaves every such device that hasn't come back yet with its data, and so does a second
    rotation within the 90 days, which replaces `auth-secret-previous`.
  - Until that day, whoever holds the old secret and a copy of the database from before the
    rotation can learn which of those sessions a deletion or a removal ended. The old secret opens
    nothing else: no session and no sign-in.
  - The old sessions stay in the database until they expire, up to 90 days. Rotating back to the
    old secret brings every one of them back, the stolen ones included. Until they expire,
    "Geräte" lists each device twice. Never rotate back to a secret that may have leaked.
  - Each device sends its notebook key again from its new session. One that signs in again only
    after another device of the account renewed the key (after a removal, a new card or a password
    change) unlocks once more with the Notfallkarte or a passkey (ADR 0036). An app without the
    update of 12.12.2026 sends nothing again and asks after every such renewal until it updates.

## An Art. 17 request through the school

A student who can sign in deletes their account under Profil, "Konto löschen". For 24 hours after
"Passwort vergessen?" only a passkey or a Notfallkarte that signs in does, not the new password (ADR
0056). A student who can't, for example because the account is locked, asks their school. The school
is the controller: it checks who asks, in person (Art. 12(6)), and instructs Urbs, which helps it
answer within a month (Art. 12(3), Art. 28(3)(e)). Urbs never checks identity itself and deletes
only on the instruction.

1. The instruction comes in Textform from the school's contact in its AVV's Anlage 3. It names the
   account by the id that the student's device shows under Profil, Diagnose ("Konto-ID"), which
   the locked message links to. File it; its date and file number are the reference
   `--instruction` records. Don't ask for a name or an address, and record none.
2. The id must come from the student's own device, where Profil shows the student's name. A shared
   device can hold another student's ended session, and its Diagnose shows that account's id.
3. Run `accounts delete --account <id> --school <instructing school> --instruction <reference>
   --by <you>` without `--confirm`. It refuses a school the account isn't at. Otherwise it prints
   each of the account's schools by id and name, its sign-up date ("Angemeldet am"), the last day
   one of its devices was there ("Zuletzt gemeldet am"), and whether it
   has an address ("Adresse: ja" or "nein"), never the address. Where the instruction says when the
   student signed up or whether they signed up with an address, that must fit. If anything doesn't
   fit, or the id is unknown, ask the school again and delete nothing.
   - **The id proves nothing by itself,** because a student may have passed it on, as with a PDF of their
     entries. Ask the school for the day the student lost access, if the instruction doesn't name it. If a
     device was there after that day, delete nothing and ask the school again.
   - The other schools it lists are for you only. The command deletes only the instructing
     school's part, so never ask the other schools: that would tell them the student also uses
     this one, without a basis.
4. Run it again with `--confirm`. Tell the school's contact by the channel [Who is told](#who-is-told-by-when)
   names that its school's data for the account is deleted, and what stays: ids in logs until they
   rotate out after 10 days, log extracts longer only if a security incident needs them and then
   until it closes, entries of the sync log with ids, sizes and hashes but nothing
   readable for up to 90 days, backups until they expire after 35, and the copy on each device the
   account was signed out on, which after a lock is every device. The student removes those by
   deleting the app, or in a browser the site's data.
   - Say the same whether or not the account is gone, which is why the list holds for both. Never name another school, and never say
     whether one keeps the account. Both would tell the school that the student uses another.
   - You may add, alike in every case, that the student can delete the whole account in the app
     under Profil, "Konto löschen", once they can sign in again, or ask any other school they use.
5. Answer the instructing school within a month of its instruction (Art. 12(3)). If the deletion
   of its part can't be done in that month, for any reason, ask the Geschäftsführer before the
   month ends. The month can be extended by two further months with a notice to the school that
   gives the reasons, within the first month. Otherwise the student can delete the whole account
   in the app once it is unlocked. Never let the month pass silently.

## An Art. 15 request through the school

A student may ask what is stored about them. Whoever can sign in sees their entries in the app. For
the rest they ask their school, which is the controller: it checks who asks, in person (Art. 12(6)),
instructs Urbs, and hands the answer over, free of charge and within one month of the request (Art.
12(3)). That month is the school's, so Urbs answers within days (AVV Ziffer 5, Art. 28(3)(e)).

1. **The instruction** comes in Textform from the school's contact in its AVV's Anlage 3 and names the
   account by its Konto-ID, as for [a deletion](#an-art-17-request-through-the-school). File it. Record
   no name and no address.
2. **Match the account first.** Run `accounts delete` for it without `--confirm`, which deletes nothing,
   and compare its lines as for a deletion. The id proves nothing by itself. An answer that reaches the
   wrong person is a breach, so if anything doesn't fit, send nothing and ask the school again.
3. **Put the answer together,** in German a student understands:

   | What                                                                                            | Where it stands                                          |
   | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
   | Email address, if there is one, and when the password was last reset                            | `auth_user`                                              |
   | Passkeys and Notfallkarte: when they were made and used, and what a passkey says about its kind | `accounts show`, `auth_passkey`                          |
   | Signed-in devices: what they are, since when, and when they were last there                     | `accounts show`, `auth_session`                          |
   | When the key backup was opened, and with what                                                   | `recovery_event`                                         |
   | A lock with its time and reason, and the day an unused account is deleted                       | `accounts show`                                          |
   | Access to this school, and since when                                                           | `school_access`                                          |
   | The Kurswahl of each Halbjahr at this school, also in the last 90 days' changes                 | `sync_row`, `command_log`                                |
   | The number, size and times of the encrypted entries and photos at this school                   | `sync_row`, `blob`, and the bucket for the photos' times |

   Name hashes and keys as such, and print none. For the encrypted entries, point to the app: nobody
   else can read them.

4. **Leave out every other school.** If the account is at another one, neither its name nor a count that
   includes it may show. The student gets that part through the other school.
5. **The student's own timetable views from WebUntis** hang on the WebUntis id, not on the account, and
   stay 35 days. The school has to name that id too.
6. **No command makes the answer yet.** Until one does, only test accounts exist. A query that returns
   more than ids and counts needs the Geschäftsführer's go, and only the Geschäftsführer runs it, on
   their own machine and into a file. It never lands on a host, in a chat or in a thread.
7. **Hand it over** encrypted, as [the school's exit](school-exit.md#step-2-the-export-if-the-school-chose-return)
   does with an archive: a ZIP with a password of its own, the password by phone, and every file deleted
   once the school confirms receipt.

## Evidence without plaintext

Logs expire on their own: srv-2's journal after 9 to 10 days, its copy in vitals' ClickHouse on
srv-1 after 8, backups after 35. The journal goes sooner when srv-2 logs more than its 6 GB hold;
fleet's alert `StudienbuchJournalShort` says so. The AVV lets Urbs keep logs longer to
investigate a concrete incident (Anlage 1). So export what the incident needs before then. Put the
time of the export into the file's name, so that a later one doesn't overwrite it:

```sh
ssh srv-2 "sudo -n fleet logs studienbuch-beta --since '<time>' --until '<time>' -o json --all \
  | sudo -n tee /root/incidents/<incident id>/journal-<export time>.json >/dev/null"
```

Check when the export starts, in UTC, without printing a line of it:

```sh
ssh srv-2 "sudo -n head -1 /root/incidents/<incident id>/journal-<export time>.json" \
  | jq -r '.__REALTIME_TIMESTAMP | tonumber / 1000000 | todate'
```

Take the copy on srv-1 as well when the export starts later than the incident, because the journal has
then dropped the beginning, and always when srv-2 may be compromised or is down. `<host>` is srv-2, and
in those two cases srv-1, where the folder is made first. The two hosts aren't independent of
each other, so compare the two exports. The query's times are Berlin's:

```sh
ssh srv-1 "clickhouse client --readonly 1 -q \"SELECT ts, unit, ident, priority, msg FROM vitals.logs
  WHERE host = 'srv-2' AND unit = 'fleet-service@studienbuch-beta.service'
    AND ts >= toDateTime('<YYYY-MM-DD hh:mm:ss>', 'Europe/Berlin')
    AND ts < toDateTime('<YYYY-MM-DD hh:mm:ss>', 'Europe/Berlin')
  ORDER BY ts FORMAT JSONEachRow\"" \
  | ssh <host> "sudo -n tee /root/incidents/<incident id>/journal-copy-<export time>.json >/dev/null"
```

The copy leaves out the text of lines over 4096 bytes. Beta's route writes no Caddy access log on
srv-2 (`/var/log/caddy`, checked 11.12.2026), so the journal is the request record.

Also copy into the record the output of the checks you ran: `fleet status`, `calder runs`,
`import status`.

- Right after an export, write the SHA-256 of every exported file into `record.md`, and
  [send the sums to the legal thread](#the-record-goes-to-the-legal-thread). They stay after the
  evidence is deleted:

  ```sh
  ssh <host> "sudo -n sh -c 'cd /root/incidents/<incident id> && find . -type f ! -name record.md -exec sha256sum {} +'"
  ```

- Never print an export or `record.md`. What an agent prints or types stays in its thread, and the
  hosts' backups keep that for up to a year. Filter on the host, and print counts and times. Where an
  id has to be read, read only that.

- Evidence stays on srv-2, in `/root/incidents/<incident id>/`. Never copy it to a laptop, a chat, an
  issue, a pull request or this repository. If srv-2 itself may be compromised, put a second copy in
  the same folder on srv-1, and check it against the sums. The copy leaves out `record.md`, which is
  kept on srv-1 then:

  ```sh
  ssh srv-1 "sudo -n install -d -m 0700 /root/incidents"
  ssh srv-2 "sudo -n tar -C /root/incidents --exclude=record.md -c <incident id>" | ssh srv-1 "sudo -n tar -C /root/incidents -x"
  ```

- `/root/incidents` has no backup on either host, because a backup would keep the evidence for up to a
  year after the incident closed.
- Never copy the database, a dump, a backup snapshot or a device's data as evidence. Answer a
  question about the database with a query that returns ids and counts, never `data` columns or
  email addresses, and only with the Geschäftsführer's go.
- Never stop or delay the retention timers. Export first, so the clocks can keep running for
  everyone else's data.
- The folder goes when [the incident closes](#closing-an-incident), on both hosts.

## Closing an incident

An incident closes when the cause is fixed on beta, the reports above are sent, and the record
holds the timeline, the facts, the effects and the actions taken (Art. 33(5)). Write what would
have caught it sooner as a follow-up, and fix the cause where the code allows.

Then, in this order:

1. Send the Urbs legal thread the complete record, with the SHA-256 sums
   ([what goes into the message](#the-record-goes-to-the-legal-thread)). If a receipt itself lies in
   the folder, ask the thread where it goes.
2. Wait until it confirms that it holds the complete record. Without that, deleting the folder deletes
   the only documentation, which GDPR Art. 33(5) asks Urbs to keep.
3. Delete the incident's folder on srv-2, the exported logs included, and on the same day the one on
   srv-1 if there is one.
4. Tell the thread the date of the deletion.

## The legacy app

The legacy app at studienbuch.app is on the market with a paid licence, so the CRA applies to it
already (Art. 14 since 11 September 2026). For it, Urbs is the controller, not a processor:

- Urbs notifies the HmbBfDI itself, as in the last row of [Who is told](#who-is-told-by-when).
- If the risk is high, Urbs tells the people affected itself (Art. 34(1)).
- Urbs informs the school as a courtesy.
- CRA reports go as for the new app.

The legacy server holds the data and answers the API, outside fleet. srv-2's Caddy serves the
legacy web app at `studienbuch-app.schnau.dev`, proxied from studienbuch.app. It keeps the access
logs at most 9 days (fleet's `caddy-access-logs` realizer), so copy them within a week. They hold
IP addresses, so copy only the incident's days.

Caddy rolls the file at midnight UTC, and again whenever it reaches 100 MB, which a flood of
requests can cause. File names give the moment of the roll in UTC, so a midnight file holds the
day before it. For each UTC day the incident touches, copy the midnight file named for the next
day and every file rolled by size during the day itself. 00:00 to 01:00 in Berlin (02:00 in
summer) belongs to the previous UTC day. `ls` on srv-2 shows times in Berlin time, so go by the
names.

```sh
ssh srv-2 "sudo -n cp \
  /var/log/caddy/access-studienbuch-app.schnau.dev-<day + 1, YYYY-MM-DD>T00-00-00*-time* \
  /var/log/caddy/access-studienbuch-app.schnau.dev-<day, YYYY-MM-DD>T*-size* \
  /root/incidents/<incident id>/"
```

If the incident reaches today, the entries since midnight UTC are in the file without a date,
`access-studienbuch-app.schnau.dev.log`, and in today's `…-<today>T*-size*` files. Copy those too.
`cp` names a pattern that matches no file, such as a day without a size roll, and still copies
the rest.
