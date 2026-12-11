# Legacy students' data at the switch

Design for Later.4 and the M6 switch, 11.12.2026. Page: `design/legacy-switch.html`. Read-only research: legacy code (`~/Code/Studienbuch-legacy` main, and `~/Code/Studienbuch-legacy-dsb`, the source of the live API), main at `origin/main`, one read-only `asc` listing. Nothing touched legacy production, its database or real student data.

## In short

- **No server holds a student's homework, grades, absences, signatures or photos.** The live legacy API (Prisma schema in `Studienbuch-legacy-dsb/packages/db/prisma/schema.prisma`) stores license keys without any link to a person, teacher accounts and school data. The Flutter app keeps everything a student enters in its own SQLite file and folder on the device, and syncs none of it (`lib/features/sync/sync_service.dart` pulls timetables only). Later.4's note "legacy data lives in the studienbuch-legacy2 DB" is wrong.
- **So there is nothing to fetch "through the old API", and nothing to prove to it.** The only copy is the file on the student's device. The device that holds it is the only place an import can run.
- **The rewrite can read that file without any change to the old app,** because it ships as the old app's next version: Android already does (`dev.schnau.studienbuch`, M6.2), and Android keeps an app's files across an update. iOS does too if the rewrite ships as the next version of the App Store record "IGS Lilienthal" (Q2). The web app reads the old web app's browser storage once both run on `studienbuch.app` (Q3).
- **Recommendation: import, in two steps.** Step 1, at the switch: everything goes into an encrypted archive in the notebook, "Aus der alten App", lossless and with no course mapping. Step 2, later: "In Noten übernehmen" turns archive entries into live grades, absences and homework where the school data has the term and the course.
- **The import blocks M6.2's production release, not M6.3.** On Android the store update replaces the old app on every phone with auto-updates. Without step 1 in that release, students lose sight of their data at that moment. Shutting the API (M6.3) loses nothing: the old app never checks its key again after setup, so it keeps showing its local data and only stops getting timetables and substitutions.

## What legacy stores, and where

### Per student

| What | Legacy table or file | Sent to the legacy server? |
| --- | --- | --- |
| Name, "volljährig", Jahrgang, license key | `users` (one row) | Only the key, to `license.check` and `license.activate` at setup |
| Course choice per Halbjahr | `semester_courses` (Halbjahr id is `year << 1 \| winter`) | No; ids of school data only, for `sync` |
| Grades | `grade_results`: date, result (REAL 0 to 15), type `written`/`oral`/`master`, two confirmation flags | No |
| Absences | `absences`: one row per course and day: date, reason, course, two "excused" flags | No |
| Homework | `tasks`: title, description, due date, done, photos (paths joined by `;`) | No |
| Signatures | SVG polylines, `signature-<grade>-{teacher,parent}.svg` and `absence-excuse-<absence>-{teacher,parent}.svg`: files in the documents folder up to schema v5, the `stored_media` table from v6 | No |
| Photos | `Documents/task_images/<random>` up to v5, `stored_media` from v6 | No |

- The content tables (`grade_results`, `absences`, `tasks`, `courses`, `teachers`, `semester_courses`) are identical from drift schema v1 to v6 (`apps/flutter/drift_schemas/`). `users` exists from v2, `stored_media` from v6. One reader covers every build that ever shipped.
- Dates are Unix seconds (drift's default, `drift/lib/src/runtime/types/mapping.dart`), written from local wall time on a German phone.
- An absence group shares one parent signature, saved once per row. Each course's teacher signs that course's row (`features/absences/absence_view.dart`).
- The legacy server's student-related rows: `LicenseKey` (key, activation time, expiry, super-key flag) and `CourseSubscription` (push tokens, which no build since April 2025 sends). `license.check` answers `VALID` for any key that exists; its expiry and reuse checks are commented out (`packages/api/src/router/license.router.ts`).

### Per install

| Install | Identity | Schema | Where the data sits | Reachable by the rewrite |
| --- | --- | --- | --- | --- |
| Android, Play and the APK on studienbuch.app since 08/2026 | `dev.schnau.studienbuch` 1.4.7 (5) | v5 | `/data/user/0/dev.schnau.studienbuch/app_flutter/` | Yes. The rewrite is this package's next version |
| iOS "IGS Lilienthal" | `de.haukeschnau.classMate` 1.4.3, on sale since 05/2025, Urbs team (ASC 6449227364) | v5 | `<container>/Documents/` | Only if the rewrite ships as this record's next version (Q2). The rewrite's own record (ASC 6751515035) has never shipped |
| Web | `https://studienbuch.app`, Flutter web since 13.08.2026 | v6 | OPFS `drift_db/database/` (`meta`, `database`, `journal`); IndexedDB blocks on browsers without OPFS | Yes for OPFS, once the rewrite's web app runs on that origin (M6.1, Q3) |
| Old Android | `de.haukeschnau.class_mate` 1.4.4 | v5 | its own sandbox | No. It can never be updated (Play account closed 25.04.2026). It keeps working offline as the student's archive |

Paths checked in source: `getApplicationDocumentsDirectory()` is `app_flutter` on Android and `Documents` on iOS, and drift_flutter 0.3.1 keeps `database.sqlite` there (`drift_flutter/lib/src/native.dart`). On the web drift 2.34 puts the database under OPFS `drift_db/<name>`, and package:sqlite3 3.5.1's `SimpleOpfsFileSystem` stores the raw SQLite bytes in the file `database` (`sqlite3/lib/src/wasm/vfs/simple_opfs.dart`).

## How a student proves the data is theirs

They don't have to. The data sits in this app's sandbox, or in this browser's storage for this origin, and nowhere else. The rewrite reads what is already its own. The brief's three options each answer a question that doesn't arise here:

| | Legacy key | One-time code from the old app | Export file | In place (recommended) |
| --- | --- | --- | --- | --- |
| What it unlocks | Nothing: there is no server copy | A server copy the old app would first upload | The file | The file the old app wrote |
| Change to the old app | None | A Flutter release on every platform | A Flutter release on every platform | None |
| Server cost | Load 1,151 key hashes from legacy production | An upload endpoint and storage, of plaintext or with its own transfer encryption | None | None |
| Student's steps | Type the key | Export, note a code, type it | Export, find the file, pick it | Sign in, tap "Übernehmen" |
| Privacy | | Content on a server | A plaintext file in Downloads or iCloud Drive | Nothing leaves the device unencrypted |

What a legacy student does need is a **Zugangscode**: sign-up requires one. After the store update replaced the old app, a student without a code sees only the welcome screen. Codes must reach every legacy student before M6.2's release (Q4, Q5).

## Step 1: the archive, at the switch

### What the student sees

1. **Every start** the app looks for legacy data once. Nothing found means nothing shown, ever.
2. **Before sign-in**, the welcome screen adds one line: "Deine Einträge aus der alten App sind auf diesem Gerät. Du kannst sie übernehmen, sobald du angemeldet bist. Den Zugangscode bekommst du von deiner Schule."
3. **After onboarding**, Übersicht shows a card "Einträge aus der alten App". It opens a sheet with the counts per Halbjahr ("Sommer 2026: 12 Noten, 3 Fehlzeiten, 18 Hausaufgaben") and one sentence: "Sie werden verschlüsselt in dein Studienbuch übernommen und danach von diesem Gerät gelöscht." Buttons: "Übernehmen" and "Nicht übernehmen". Closing the sheet keeps the card.
4. **"Übernehmen"** queues the import and opens the archive at once, offline too.
5. **The archive**, "Aus der alten App", reached from the card and from Profil: Halbjahr, then course, then entries, in legacy's own words ("Klausur", "Mündlich", "Gesamtnote", "entschuldigt", "bestätigt"), signatures drawn with M4.3's `SignatureView`. It is read-only, with one action, "Alle löschen", which asks first.
6. **"Nicht übernehmen"** asks, then deletes the legacy files. Until either button is used, Profil keeps a row for it.

Screens start from their legacy counterparts as AGENTS.md says: the archive's grade and absence rows from legacy's grades card and absence list.

### Reading the source

The importer core is one pure function over the legacy tables; three small adapters hand it the tables and the media:

- **Android:** Expo's file API only reaches `files/` and `cache/` (`expo-modules-core`, `FilePermissionService.kt`), not `app_flutter/`. The app's own module `modules/device-files` gets an Android side with one function that renames `app_flutter/` to `files/legacy/`, an atomic rename within the app's data. expo-sqlite then opens `files/legacy/database.sqlite`, and expo-file-system reads the SVGs and photos. Open it read-write, so SQLite rolls back a hot journal the old app may have left.
- **iOS:** `Documents/` is Expo's document directory already. Read `Documents/database.sqlite`, the SVG files and `Documents/task_images/` in place. Resolve photo paths by file name: the stored absolute paths name the old container.
- **Web:** `navigator.storage.getDirectory()`, then `drift_db/database/database`, opened with the app's sqlite-wasm from a copy. No origin check: beta and previews simply find nothing, and an E2E scenario can seed the directory.

### Entries

A new encrypted table `LegacyEntry` in `packages/core/src/legacy/`, ids `random` (#236), one row per legacy record:

```ts
{
  importId,                       // the import that wrote it
  legacyId: { table, id },        // for step 2 and for photos that come later
  kind: "Grade" | "Absence" | "Homework",
  halbjahr: "Sommer 2026",        // legacy's rule: Winter August to January, Sommer February to July
  date,                           // PlainDate in Europe/Berlin: grade date, absence day, due date
  course: { name, code, teacher }, // labels as legacy showed them
  grade?: { type: "Written" | "Oral" | "Overall", value },          // value exactly as stored
  absence?: { reason },
  homework?: { title, description?, done },
  confirmed: { teacher: boolean, parent: boolean },                 // legacy's flags, verbatim
  signatures: { teacher?: Signature, parent?: Signature },          // M4.3's format
}
```

- Text stays whole up to 4,000 characters; beyond that it ends in "…" (legacy's form allowed 500).
- **Signatures** convert from legacy's SVG to M4.3's strokes: read `viewBox` and each `<polyline points>` (signature 5.5.0 in iOS 1.4.3 and Android 1.4.7, and 6.4.0 in the web build, all write polylines; 6.4.0 writes a lone point as `<circle>`), then `Signature.fromPoints(strokes, viewBox, room)`. `signedOn` is the record's date, because legacy kept no signing date. A flag without a drawing stays a flag.
- Each entry stays far below a sealed row's 32 KiB: a few hundred bytes plus at most two signatures of 6 KiB.
- `LegacyImport`, encrypted, `onePerSpace`: `{ imports: [{ id, source, on, entries }] }`. `source` is SHA-256 of the legacy key and its activation time from `users`, or of the content when `users` is missing. It travels only inside the ciphertext.
- Mutators: `legacyImport.start` (refuses `AlreadyImported` for a known `source`), `legacyEntry.add` (up to 64 entries, `Bounds.maxSealedWrites`), `legacyEntry.delete`.

### Writing it

- **One local transaction.** A new `SyncClient.mutateAll` queues several commands in one local transaction; each stays its own command on the wire. The import is `start` plus `ceil(n / 64)` `add` commands in one `mutateAll`, so a crash leaves all of it or none. Today `mutate` commits each command alone (`SyncClient.ts`), and a crash after the marker but before the last batch would lose the rest for good once the files are deleted. "Alle löschen" uses `mutateAll` too.
- **Deleting the legacy files** happens once the device's base rows hold the marker and all its entries, that is, once the server confirmed them. On Android it deletes `files/legacy/`; on iOS the named files and `task_images/`; on the web the OPFS directory. Deleting also takes the plaintext out of future iCloud and Google backups.
- **Photos** need M4.3's photo blobs (its PR 3). Until those exist, the importer takes everything else and keeps the legacy folder; a later release adds the photos to their entries by `legacyId` and then deletes the folder. Profil says "Fotos folgen".

## Step 2: "In Noten übernehmen", later

Turns archive entries into live rows, so they count in Noten, Fehlzeiten and Hausaufgaben. Each adopted entry leaves the archive in the same command.

- **Term:** the school's `Term` that contains the entry's date. School data starts with the first WebUntis import (`ImportRun` reads the current school year only), so earlier years never get terms, and their entries stay archived.
- **Course choice:** the notebook's `Enrollment` for that term. If there is none, propose one from legacy's courses of that Halbjahr: Jahrgang from legacy's graduation year, class from the courses' class, the student confirms. `enrollment.set` refusals keep that term archived. **M3.12** plans to bound `enrollment.set` to current and later terms; it should bound the course-space membership instead, so a past term's choice can still be recorded, by this import and by a student catching up.
- **Course:** a chosen course whose name equals legacy's code after lowercasing and dropping everything but letters and digits; else the one chosen course of the same subject; else the student picks or leaves it. A review screen shows every course mapping before anything is written, because a grade filed under the wrong course counts in the wrong Stand.
- **Grades:** `written` becomes `Written`, `oral` `Oral`, `master` `Overall` as a Zwischenstand (no guessing which one was the Zeugnisnote). Values go unchanged into terms on the points scale only, recorded as `Points` (#248). A value the scale refuses, such as 12.5 for a Klausur, stays in the archive. Nothing converts between scales, as #248 decided.
- **Absences:** one `Absence` per legacy row, with that day as its one lesson. Legacy counted one Fehlzeit per course and day, and each course's teacher signed its own row, so rows don't merge. The parent signature goes on each.
- **Homework:** all entries whose course maps; `doneOn` is the due date for done ones.
- **Signatures** move over once grades have them (parity sweep gap 1).
- A `legacyEntry.adopt` command runs the same checks as `grade.record`, `absence.record` and `homework.create` (shared functions in core, not copies) and removes the entry.
- **When:** a switch at the start of a school year leaves no current-term legacy data, so step 2 can wait and fold into M4.6, which needs earlier Halbjahre for every Jahrgang 13 student anyway. A switch in the middle of a year needs step 2 in the same release.

## Failure paths

- **Half-finished import:** impossible locally (one transaction). A crash while reading queues nothing, and the offer comes back.
- **The same legacy data twice:** `legacyImport.start` refuses a known `source` on the device, before anything is queued. If the queued import is thrown away before the server confirmed it, as by a sign-out that drops unsent work, the files are still there, so the offer returns and the server never sees a duplicate. A crash between confirmation and deletion: the next start finds the marker, skips the import and deletes the files.
- **Another account on the same device:** whoever signs in while the files exist gets the offer. After the first confirmed import they are gone.
- **Two devices:** a source exists on one device only (one sandbox or one origin), so two devices can't import the same one. The archive syncs to the others. A phone and the legacy web app are two sources with different data, and both imports stay.
- **Offline:** reading and queueing work offline; the deletion waits for the confirmation. A week in flight mode keeps the files a week.
- **A damaged file:** each table decodes through Schema. A table that fails is named on the sheet ("Hausaufgaben konnten nicht gelesen werden"), the rest imports, and the files stay.
- **Uninstalled before the import:** the data is gone, as legacy's own notice says today.
- **Older Studienbuch on a second device:** it must ignore sealed rows of the two new tables. Check it the way #223 did for `Absence`.
- **Limits:** Safari deletes a site's storage after seven days without a visit, so some web data is gone already. Browsers that fell back to IndexedDB aren't read.

## What the servers learn, and the notices

- **The legacy server learns nothing.** The import sends no request; reading a local file makes none.
- **The rewrite's server** sees sealed rows: their number, padded sizes and the time of the burst, all of which the notice already names. Table names and the `source` hash travel inside the ciphertext.
- **Legal (lessons.md, "Legal text"):** the wording below is a draft for the legal thread; no notice changes in this design. The IGS Lilienthal page is Urbs's wording, changed only with Urbs's text.

Rewrite's notice (`Datenschutz.tsx`, section 3, a new part after "Übernahme aus dem Stundenplansystem"):

> **Übernahme aus der alten App.** Haben Sie auf diesem Gerät die App „IGS Lilienthal" genutzt, bietet Studienbuch an, die dort gespeicherten Noten, Fehlzeiten, Hausaufgaben und Unterschriften zu übernehmen. Die App liest diese Daten nur auf Ihrem Gerät und speichert sie verschlüsselt in Ihrem Studienbuch, wie alles, was Sie selbst eintragen. An den Server der alten App wird dabei nichts gesendet. Nach der Übernahme löscht die App die alten Dateien von Ihrem Gerät. Übernehmen Sie nichts, bleiben die alten Daten auf dem Gerät, bis Sie sie in der App löschen oder die App deinstallieren. Im Browser gilt das für Daten, die die alte Web-App unter studienbuch.app gespeichert hat.

Legacy notice (`IgsLilienthalDatenschutz.tsx`), proposals for Urbs:

> Section 2, new last sentence: Mit dem Update auf Studienbuch 2.0 ersetzt Studienbuch die App „IGS Lilienthal" auf Ihrem Gerät; ab dann gilt die Datenschutzerklärung unter studienbuch.app/datenschutz.
>
> Section 5, new sentence: Nach dem Update auf Studienbuch 2.0 bleiben die Daten auf Ihrem Gerät, bis Sie sie in Studienbuch übernehmen oder löschen.
>
> Section 3 or 5, from M6.3: Seit dem [Datum] beantwortet unser Server keine Anfragen der alten App mehr. Die Aktivierungszeitpunkte der Lizenzschlüssel löschen wir am [Datum].

The title "(Android, Paket dev.schnau.studienbuch)" needs "and iOS" if Q2 goes in place. The App Store record's privacy URL and App Privacy labels change with the release either way.

## The switch, in order

1. **Codes:** every legacy student holds a Zugangscode (pupils only after the AVV and the Schulleitung's approval, as the legal thread set).
2. **M6.1, studienbuch.app moves:** keep `/api/*` proxied to the Strato host until the shutdown date. Serve a service worker that unregisters itself and empties the `studienbuch-*` caches at `/studienbuch_service_worker.js` and `/flutter_service_worker.js`: the legacy web app registered one at the root scope that serves same-origin files cache-first and falls back to the cached Flutter `index.html` offline. Never send `Clear-Site-Data: "storage"`; it would wipe the OPFS data the web import reads.
3. **Announce** four weeks before the release, through the school, on studienbuch.app and in "Neu in dieser Version" (wording below).
4. **M6.2, store release** with step 1: Android `dev.schnau.studienbuch` with a version code above 5; iOS per Q2, version 2.0.0 (above 1.4.3).
5. **M6.3, the old API ends** on its date: `/api/trpc/*` answers 410. The old apps keep their local data and say "Vertretungen konnten nicht geladen werden." (`models/agenda_store.dart`); the timetable stops changing. No fake empty answers, which would read as "keine Vertretung". Then, with Hauke's go, the Strato host and `studienbuch-legacy2` (license keys and activation times) are deleted after a final dump kept as the notice says.

### Wording for students

With the import:

> **Studienbuch wird neu.** Ab dem [Datum] ersetzt die neue Studienbuch-App die App „IGS Lilienthal". Deine Noten, Fehlzeiten, Hausaufgaben und Unterschriften liegen nur auf deinem Handy. Die neue App übernimmt sie, wenn du dich auf demselben Handy anmeldest. Lösche die alte App deshalb nicht vorher und setze dein Handy nicht zurück. Den Zugangscode für die Anmeldung bekommst du von der Schule.

Without the import:

> **Studienbuch wird neu.** Ab dem [Datum] ersetzt die neue Studienbuch-App die App „IGS Lilienthal". Deine bisherigen Noten, Fehlzeiten, Hausaufgaben und Unterschriften übernimmt sie nicht, weil sie nur auf deinem Handy liegen. Schreib dir bis zum [Datum] auf, was du behalten willst, zum Beispiel deine Noten für die Abiturberechnung.

## The alternative: no import

- **Android:** the update replaces the old app, and the data stays invisible in the sandbox until the app is uninstalled. Showing it at all needs the reader and an archive view, which is most of step 1.
- **iOS, if the rewrite keeps its own record:** the old app stays installed and keeps showing its data offline. That is an acceptable archive, and the cheapest iOS answer under D10.
- **Web:** the data stays in the browser until it is evicted, unreachable once M6.1 replaced the Flutter app.
- **An export file for students to keep** needs a Flutter release: an iOS build with a Flutter toolchain on a Mac, App Review, and a web deploy. That costs as much as a bridge release and leaves a plaintext file on the phone.

## PR split

1. **`feat(sync): several commands in one local transaction`** (`packages/sync`, xhigh). `SyncClient.mutateAll`; tests: a failure in the third command queues nothing, each command pushes and is refused on its own, a replay keeps their order.
2. **`feat(core): entries from the old app`** (`packages/core/src/legacy/`, xhigh). `LegacyEntry`, `LegacyImport`, their mutators and the schema version; `LegacyDatabase.entries`, the pure parser for drift schemas v1 to v6 with dates, Halbjahre and signature conversion; fixtures generated from `drift_schemas/*.json` with synthetic rows (no real data); an ADR ("Legacy data is imported on the device") and a scenario contract. Needs M4.3 PR 1's `Signature` module.
3. **`feat(app): Einträge aus der alten App`** (high). The Android side of `modules/device-files`, the iOS reader, the welcome line, the card and sheet, the archive screen, the deletion. Proof: seed a synthetic legacy folder into the rewrite's sandbox (Android `run-as`, iOS the simulator's data container) and into OPFS on the web; then the card, the import offline, a restart, two devices. Never legacy production, never real data.
4. **`feat(web): Einträge aus der alten Web-App`** (high, Q3). The OPFS source. Its E2E scenario seeds `drift_db/database`.
5. **Later, `feat(app): Einträge aus der alten App in Noten übernehmen`**: step 2, after grade signatures, M3.12 and with M4.6.

Platform work outside these PRs: the iOS identity (Q2): `ios.bundleIdentifier` in `app.config.ts`, `appId` 6449227364 in `.calder/ci.ts`, the AASA app id in `deploy/environments.ts`, Associated Domains on the App ID `de.haukeschnau.classMate` (a store write, Hauke's go), TestFlight testers reinstall once. It has to happen before record 6751515035's first submission. Then M6.1's two items above and M6.3's steps.

## Questions for Hauke

1. **Import at all?** Recommend yes, step 1 at the switch. Android's update replaces the old app anyway, so "no import" there means the data disappears from view; the reader that prevents that is most of the work.
2. **iOS: ship the rewrite as the next version of "IGS Lilienthal" (`de.haukeschnau.classMate`)?** Recommend yes. iOS then works like Android: students get it with their updates, nothing changes in the old app, and the landing page's App Store link already points there. It revises D10 for iOS only; Android stays `dev.schnau.studienbuch`. If no: no import on iOS, and the old app stays installed as the student's archive.
3. **Web: read the old web app's storage on studienbuch.app?** Recommend yes. It is one small adapter, and it works only once M6.1 serves the rewrite on that origin.
4. **When?** Recommend the start of school year 2027/28, with codes out before the store release. Every legacy record is then from a finished Halbjahr, so step 1 covers it and step 2 can wait for M4.6. A switch on 1 February would need step 2 in the same release.
5. **Old license keys as Zugangscodes?** Recommend no. A key proves nothing (any existing key checks as valid, and keys were shared), and loading them means a read of legacy production. The school hands out codes as for every student.

## Notes for the orchestrator

- Later.4's detail ("Legacy data lives in the studienbuch-legacy2 DB") and M5.26's condition for it describe a server migration that can't exist. Nothing of a student's content runs through a server or the school zone.
- The brief said the import should block M6.3. It should block M6.2's production release; M6.3 needs only its date, the notice and the 410 answers, after M6.2.
- M3.12 (bound course membership) interacts with step 2; see "Course choice" above.
