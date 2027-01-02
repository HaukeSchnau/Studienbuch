# Studienbuch

Studienbuch is a school planner for students: the timetable and substitutions imported from WebUntis, homework, grades, absences and the signatures they need. Teachers and parents join later. Until a school enables the Lernplattform tier, nothing a student writes reaches a teacher or the school ([ADR 0029](docs/adr/0029-planner-first-teacher-flows-behind-a-school-capability.md)). It is local first: every device keeps its data in SQLite and syncs when it can. One Expo app runs on iOS, Android and the web, a TanStack Start site carries the landing page, legal pages and the operator console, and one Effect server process serves both and runs sync.

The repository is in a from-scratch rewrite (milestone M0 started 2026-10-28). The old tree is at the `legacy-2026-10` bookmark. Nothing comes back from it without review ([ADR 0002](docs/adr/0002-restart-in-place.md)).

## What Studienbuch never compromises on

### 1. It works offline

Screens read local SQLite and never wait for the network. A write lands in the local database and the outbox in one transaction and shows at once. The server confirms or refuses it later, and a refusal stays on screen with its reason. A phone in flight mode for a week is a normal state, not an error path. Teachers are the exception. They will get an online view with no local database on their own devices (ADR 0029).

### 2. Students' privacy

Most users are minors. Grades, absences, homework, signatures, photos and the display name are end-to-end encrypted: they leave the device as an envelope plus ciphertext, and the server enforces membership, roles, key epochs and signatures without reading them. School data stays readable, because the server imports it. Our privacy claim names what the server still sees: the email address of accounts that use one, course choices, who is in which space, activity times, padded sizes, school data, and crash reports that name no account and quote no text.

### 3. Three platforms

iOS, Android and the web are one Expo app. A feature works on all three, or the PR says why not. The landing page shows the app's screens with demo data. Every screen on it is built from the app's own parts in `packages/domain-ui`, such as `DayWave`, `WeekGrid`, `CourseGrades`, `AbsenceSlip` and `HomeworkLine`, with the demo data in `apps/web/src/features/marketing/Demo.ts`.

### 4. Long-term maintainability

Before adding functionality, check whether shared logic belongs in its own module. Duplicate logic across files is a defect. Change existing code instead of adding a local workaround next to it.

## A note from Hauke

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

## Glossary

People:

- **you**: the agent reading this file.
- **Hauke**: the owner. He judges work on PR previews and beta, not by reading code.
- **the orchestrator**: the agent that plans work packages, assigns file ownership and merges PRs.
- **student, teacher, parent**: the product's users. v1 serves students.
- **operator**: someone running Studienbuch itself, through the console.

Places:

- **dev instance**: `devenv up` in one worktree, on localhost.
- **preview**: a PR's release build at `pr-<n>.studienbuch.schnau.dev` (Tailnet), with its own database and the demo school.
- **beta**: `beta.studienbuch.app`, deployed from every green push to `main`, with the demo school. Its import reads IGS's WebUntis on schedule (go 1, D107) and publishes IGS's school data (go 2, D114), which only Hauke's own accounts are admitted to until the school signs the AVV. TestFlight and Play internal builds point at it.
- **device**: one installation's local database. In a browser, `?device=a` and `?device=b` are two virtual devices, each with its own storage.

The domain. UI copy is German, code is English:

| UI                  | Code                    | Meaning                                                                                          |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| Schule              | `School`                | A school using Studienbuch. Its rules are fields of its row                                      |
| Schulprofil         | `SchoolProfile`         | One school's conventions and timetable source                                                    |
| Schuljahr, Halbjahr | `SchoolYear`, `Term`    | The school year and its halves                                                                   |
| Ferien, Feiertag    | `Closure`               | Dates without school                                                                             |
| Stunde, Block       | `Period`                | A named time slot of the school day                                                              |
| Jahrgang, Klasse    | `Cohort`, `SchoolClass` | Students who entered together, and a class within a cohort in one year                           |
| Fach, Kurs          | `Subject`, `Course`     | Mathematik; a lasting teaching group such as "MA23"                                              |
| Kurswahl            | `Enrollment`            | The courses a student takes in one term                                                          |
| Stunde (im Plan)    | `Lesson`                | One dated lesson with teacher, room and any change                                               |
| Klausur             | `Exam`                  | One dated exam of a course, such as a Klausur or a Lernkontrolle, without who sits it            |
| Vertretung, Entfall | `ChangeKind`            | What changed about a lesson                                                                      |
| Stand               | `ImportStatus`          | When the school data was last imported                                                           |
| Mein Studienbuch    | `Notebook`              | A student's personal space at one school                                                         |
| Hausaufgabe         | `Homework`              | A task for a course with a due date                                                              |
| Note                | `Grade`                 | Klausur (`Written`), Mündlich (`Oral`), or Zeugnis and its Zwischenstand (`Overall`)             |
| Prüfungsfach        | `ExamSubjects`          | P1 to P5 and their exams' results. P1 and P2 count twice in a Schnitt in Jg. 12 and 13           |
| Kursstand, Schnitt  | `Standing`              | A course's Stand: its confirmed `Overall`, else an ≈ estimate. Schnitt: the mean over courses    |
| Abiturschnitt       | `Abitur`                | Where the Q-phase Stände lead: Block I, Block II and the Durchschnittsnote, marked ≈             |
| Fehlzeit            | `Absence`               | One or more days of absence, the lessons missed on them and a reason                             |
| Unterschrift        | `Signature`             | A drawing captured on the student's device. It proves nothing about identity                     |
| Konto, Zugangscode  | `Account`, `AccessCode` | A login, and the one-time code that grants it a school                                           |
| Notfallkarte        | `RecoveryCode`          | A saved code that restores the account's key on a new device                                     |
| Gerät koppeln       | `Pairing`               | Moving the key to a new device by QR code                                                        |
| Ersetzte Fassung    | `Replaced`, `Version`   | A text or signature a change on this device took from another device's version, kept on a card   |
|                     | `Space`                 | The unit of sync: a set of rows and its members                                                  |
|                     | `Membership`            | Who receives a space, with a role                                                                |
|                     | `Mutator`               | A named, pure change to rows. It runs on the device, and for readable tables again on the server |
|                     | `Refusal`               | A mutator's typed reason to reject a change, shown as "Nicht übernommen"                         |
| Schlüssel           | `SpaceKey`              | The key of one encrypted space in one key epoch. Only members' devices hold it                   |

## The four ways to hurt yourself

1. **Logging the school out of WebUntis.** Two logins with one WebUntis account log each other out, and beta's import logs in on schedule with the IGS account. Develop and test the import against TinySchool and the synthetic school. A live login needs Hauke's go and beta's import paused first: `ssh srv-2 sudo -n fleet console studienbuch-beta import pause --by <you>` returns once no run reads, and `import resume --by <you>` ends it after the login. The import pauses itself after a refused password or two lost sessions in a row; `import status` says so, and `import resume --by import` ends that pause. Accounts: beta's import, webuntis-api's live tests and the M2 corpus capture share one IGS account, so every live test or capture runs `import pause --by <ref>` first and `import resume --by <ref>` after, and a capture and a live test never overlap. Legacy production (studienbuch.app) never logs into WebUntis.
2. **Baking in an origin.** One web build serves every preview, beta and later prod. `EXPO_PUBLIC_API_URL` exists for native builds only, set for the store builds in `.calder/ci.ts` and for local builds by `apps/app/build-ios-simulator.sh` and `apps/app/build-android-apk.sh`.
3. **Leaking plaintext.** Content of encrypted tables exists in plaintext only on devices. Logs, spans, error messages, the command log, Postgres, dumps and the blob store carry ids, tags and ciphertext. Real names and real student data stay out of fixtures, logs and the repository. School data follows the same rule in logs and spans: `Telemetry.textless` on the server and `Textless.loggers` on devices write a failure as its tags, codes and frames wherever it sits in a log line, never its message, and log messages and annotations take ids, tags and counts, never a value turned into text. `main.test.ts` seeds invented names into a school and finds none in what the server logs.
4. **Changing srv-2 by hand.** Previews, beta, their databases and the app stores change only through the pipeline (Calder and the Alchemy stack). Reading status and logs is fine. Anything that writes needs Hauke's go at the time, with two exceptions: during an incident, the operator creates and fills its folder under `/root/incidents/`, and deletes it when the incident closes ([the runbook](docs/operations/incident-response.md)); and after a proven false alarm, beta may be opened with `restore open --confirm` and deployed again, where one unclear check means asking first ([restore.md](docs/operations/restore.md#when-the-server-closes-by-mistake)).

## Hit every surface

The most common defect is a change that works where you tested it and is missing everywhere else. Before calling work done, walk this list and say which entries applied:

- **Platforms.** iOS, Android and the web app under `/app`. A native-only API needs a web answer, and the reverse.
- **Apps.** The Expo app, the landing page (its phones show app screens with demo data) and the operator console.
- **Offline.** The change works offline, survives a restart and converges after reconnecting. A refusal shows with its reason.
- **Two devices.** The same student on two devices, or `?device=a` and `?device=b` side by side, ends in the same state.
- **Table class.** Readable tables (school data, `Enrollment`) and encrypted tables (notebook content) take different write paths. A mutator writes one class only.
- **Old clients.** The server deploys before clients, so the app one release back must keep working against the new server. Stored row JSON changes additively; a breaking change gets a new table name. To check, run an old commit's Metro from a second workspace on the port your dev instance proxies `/app` to, and the browser runs the old app against the new server without a build.
- **Reverse states.** A way in needs a way out and a way to see it.
- **Docs.** Check whether the change makes this file, the atlas, an ADR or a scenario contract wrong.

## Dev environment

devenv on localhost is the dev environment, one instance per worktree ([ADR 0006](docs/adr/0006-fleet-service-instead-of-the-project-sdk.md)).

- `devenv shell` (or direnv) provides Bun, Node and PostgreSQL 18 from `nix/toolchain.nix`, and on Linux the Playwright browsers CI's shell has, from `nix/shell-env.nix`. Bun installs the dependencies when the shell starts (`bun install` by hand) and runs the server, the tools and the CLIs; Node runs Vite, Expo and the tests.
- `devenv up` starts the dev instance: PostgreSQL 18 on a socket, Garage with its bucket and key, and the server as the one origin. The server proxies `/` and `/console` to Vite and `/app` to Metro, hot reload included, and serves `/api` itself. Metro holds about 1 GB, so it starts only on request: `devenv processes start app && devenv processes wait` before you open `/app` or run E2E against the instance, and `devenv processes stop app` after. Before the server starts, a task generates the auth secret and runs `prepare`. The server gets the release variables, with `MAIL_URL=capture:`. A dev instance in `agent-service` takes `devenv processes start|stop|restart|logs <process>`, `list` and `wait` from any session. End it with `agent-service stop <name>`; on dev-hauke `devenv processes down` is refused there.
- Each worktree has its own ports, derived from its path, and keeps them across restarts. If one is taken, `devenv up` fails and names the process holding it. On dev-hauke it names the process only when it is yours; `systemd-run --user --quiet --pipe --wait ss -ltnp` shows everybody's. `devenv processes list` shows them. The server restarts when a file it imports changes.
- Before you point a browser, a forward or a test at your instance, take its URL from `dev-url`. The dev server names its worktree in every answer (`X-Studienbuch-Worktree`), and `dev-url` fails when the server on your port serves another worktree.
- `studienbuch-console <command>` runs the operator CLI against this worktree's database, for example `studienbuch-console status`.
- Release builds come from the flake: `nix build .#packages.x86_64-linux.bundle`, and `nix build .#checks.x86_64-linux.serverSmoke` or `.closureGuard`. Build on the tower or dev-hauke rather than srv-2.
- Test in browsers, iOS simulators and Android emulators whenever it helps. That never needs permission. Use agent-browser or Playwright against localhost, and run iOS work on m1 through `builder-control`.
- On m1, `apps/app/build-ios-simulator.sh [<server URL>]` builds the simulator app. Run it in a git clone of your pushed bookmark in its own `~/Developer/agents/<task>/`, and delete that clone when you hand back. m1's nightly cleanup lists every copy there unused for 3 days; ignored files in it count as disposable. It installs the dependencies, runs `expo prebuild` and `pod install`, runs `xcodebuild` through `builder-control`, writes each step's log to `apps/app/build/` and prints the `.app`'s path. The server defaults to beta; pass a preview's URL or a dev instance tunnelled to m1's localhost. Fix or extend this script rather than writing your own.
- `apps/app/build-android-apk.sh [--arch arm64-v8a|x86_64] [<server URL>]` builds a release APK signed with the debug key. Build on dev-hauke, not on the tower, whose CPU goes to the pool's emulators; install the APK into a pool device by its local path, since Simlock refuses `remote:` paths. Without `--arch` it holds both ABIs, since the pool's emulators are arm64 on m1 and x86_64 on the tower. It keeps Gradle's caches in `apps/app/build/gradle` and leaves no daemon running, writes each step's log to `apps/app/build/` and prints the APK's path. For a JavaScript-only change, `--swap-js <base.apk> [<server URL>]` puts a fresh bundle into an APK it built before, in about a minute. An emulator reaches a dev instance through `agent-service publish` on a port from 19000 to 19999 that forwards to your server's port.
- Stop what you started, by the PID you captured. If you lost it, the owner of your port in `ss -H -ltnp` is yours once its `/proc/<pid>/cwd` is your worktree. On dev-hauke a port without an owner in `ss` belongs to another session; leave it alone.
- Commands have one home each, and there is no Justfile ([ADR 0009](docs/adr/0009-no-justfile.md)): tools run directly (`vp check`, `vp test`), a package's commands are scripts in its `package.json` run with `vp run`, long-running processes belong to devenv, and CI is `.calder/ci.ts`.

## Test data

An empty database is a bad test.

- The demo school: `prepare` seeds it deterministically when `STUDIENBUCH_DEMO_SCHOOL=seed`, with personas: three students, and later a teacher and a parent. The first `prepare` of a school week or term, and one whose seed writes a persona otherwise, resets that persona's notebook, testers' changes included. On dev instances and previews, the welcome and sign-in screens show "Anmelden als Lena" and "Anmelden als Tom", which sign in without a password. The server decides: the app shows them when `System.info` names a development or preview server, and `Demo.signIn` refuses on every other. On beta the personas sign in with the demo password only.
- The import is measured on invented schools. Real WebUntis data stays out of the tree. `vp run import:eval` in `apps/server` measures an import against a corpus; by default it uses TinySchool, an invented school in the tree. `--corpus synthetic` measures the synthetic school, generated from the aggregates in `src/import/synthetic/calibration.json`, the realistic data agents work on (D112). CI's `import-eval-synthetic` step gates every pull request and every push to main against `baseline.json`. A change that moves a number updates `baseline.json` in the same commit (`--corpus synthetic --against baseline --json src/import/evaluation/baseline.json`).
- E2E tests (`apps/e2e`, [docs/internals/e2e.md](docs/internals/e2e.md)) create their own school per run with the `Dev` RPCs, so they run against any preview or dev instance without a reset. CI's `e2e` step needs neither: `apps/e2e/test-release.sh <bundle>` starts the release bundle with a database of its own. Beta answers no `Dev` RPC, so they don't run there.

## Verifying

- Before every push, run `calder check`. It runs `.calder/ci.ts` on your working copy like a PR, and the push reuses its results.
- While you iterate, run `vp run check:changed`. It checks format and lint on the files you changed, runs knip, typechecks the projects they affect and runs the tests beside them. Its typechecks wait for one lock per host, so worktrees side by side take turns. The app's browser tests run in Chromium outside CI and in Firefox too in CI; `CI=true vp test run <file>` in `apps/app` runs both. If Chromium can't start, check:changed leaves the browser tests out and its summary says so. The dev shell caps Vitest at four workers (`VITEST_MAX_WORKERS`); CI's shell doesn't. `vp check` and `vp test run <files>` cover the whole repository or the files you name.
- Test behavior that can break: the sync engine (outbox, rebase, refusals, convergence), encryption formats and key handling, migrations, import parsing and projection, school rules, auth and membership guards, and the logic a bug fix changed. Leave out what types guarantee, trivial code, copy text, smoke runs and mock-call mirrors.
- Extend before you add: when an existing test covers the behavior, add a row or an assertion there. Test at one layer, the lowest one that fails without your change.
- Tests sit next to their module (`Homework.test.ts`), use `@effect/vitest`, and replace dependencies through Layers, never module mocks. A helper that several tests share is a `<Name>Testing.ts` module, which only tests may import.
- Test data carries only ids a server could make: a course's space is never under the course's id. `PulledTesting` writes a device's rows and refuses the others, and so does the server tests' database.
- `it.effect` runs on a `TestClock`. Await the `Deferred`, take from the `Queue` or drain the worker instead of waiting.
- Every night CI's `test-clock-ahead` runs the Node test suites with Node's clock 60 days ahead, so a test that reads the real clock fails there before it fails pull requests. To reproduce a failure, run its suite with that step's environment from `.calder/ci.ts`; the dev shell sets `LIBFAKETIME`.
- Proof for a bug fix depends on the bug. Logic, data, state and protocol bugs get a failing test first, then the fix. Visual bugs get before and after screenshots and no test.
- Look at every user-visible change in a real client before you call it done: a browser on localhost, an iOS simulator, an Android emulator. Claim only what you saw in this session.

## Pull requests

Agents work through pull requests ([ADR 0008](docs/adr/0008-agents-work-through-pull-requests.md)).

- Work in your own jj workspace. Pull `main` with `jj-pull main` before you start and again during long tasks. Your brief names the files you own; when parallel packages run, ownership is exclusive.
- Commit with conventional titles in plain language: `fix(app): a refused homework entry keeps its reason`. The body says the problem in a sentence or two, then how you fixed it.
- Push a bookmark to Tangled (`origin`, https://tangled.schnau.dev/schnau.dev/studienbuch) and open the PR with `tangled pr create`. Merge with `calder merge studienbuch <number>`, never with the web app's Merge button, which doesn't wait for checks. Numbers up to 513 are from Gitea. GitHub is a mirror for outside contributors.
- A PR that changes what a user sees links its preview and shows before and after screenshots. At most six previews run. When they are all taken, `preview` passes as skipped with the PRs that hold them, and the PR can merge without one, since `e2e` doesn't need it; to get one, rerun `preview` once one of them closes (`calder rerun`). A PR that changes no file the bundle or the stack in `deploy/` reads, such as docs, tests or agent files only, gets no preview.
- A new or redesigned screen starts from its counterpart in the legacy Flutter app or the old web (`legacy-2026-10`), and its PR shows the two side by side. Departing from the legacy look needs Hauke's OK on that comparison first.
- The orchestrator merges once checks pass and the preview looks right. Hauke can open any preview and never has to review code.
- The catalog in `package.json` (`workspaces.catalog`) is append-only while packages run in parallel: add entries only for dependencies you introduce, and their reasons in [docs/internals/dependencies.md](docs/internals/dependencies.md). Regenerate `bun.lock` with `bun install` after a rebase, never merge it by hand.
- Reviewer agents follow [docs/internals/review.md](docs/internals/review.md): what to check per area, and what not to report.

## Documentation

Most code changes need no documentation change, because agents can read the code. A change to the architecture updates the atlas.

- `docs/architecture/` holds the atlas, the map of modules and data flows. [Architecture](#architecture) says when it changes.
- `docs/adr/` holds one decision per file: the context, the decision and why, in a few sentences. Write one when a decision is hard to reverse, surprising without context, and the result of a real trade-off. A changed decision gets a new ADR that supersedes the old one. `vp run check:atlas` fails when two ADRs share a number.
- `docs/product/` holds the legacy behavior catalogue and the scenario contracts. A scenario states a user-visible rule independent of any test runner; the E2E test implements it.
- `docs/operations/` holds procedures for running, releasing and debugging, such as the service worker's kill switch.
- `docs/internals/` holds guides for agents working on the code, such as the review guide.
- Document reasons and constraints the code can't show. Leave out feature lists, field lists, control-flow narration and PR summaries. When a documented decision changes, rewrite the text instead of appending.
- Plans, research notes and scratch files stay out of the tree. The rewrite's roadmap and design documents are at <https://files.schnau.dev/html/studienbuch-roadmap/> (Tailnet), and ADRs link into them.

## How it works

Every synced row lives in exactly one space: a student's notebook, a school, a course, and later chats and family spaces. Membership is the only read rule. Devices push commands and pull rows. A command runs its mutator from `packages/core` against local SQLite, so the screen updates at once, and waits in the outbox until the server settles it. For readable tables (`Mutate`), the server runs the same mutator again and may refuse it. For encrypted tables (`Seal`), the device's result is authoritative, and the server checks membership, key epoch, base version and signatures without reading the content. Rows come back by per-space version cursors, and a device's view is always its base rows plus a replay of its outbox. The WebUntis import is a job inside the server: a school profile turns provider records into rows, and `SyncWriter` writes them on the same versioned path. CI builds one architecture-independent JS bundle (server, landing page and console, Expo web export), and srv-2 runs it with its own Node 26 as a `Fleet.Service`, one per preview and one for beta. New JavaScript reaches phones as an over-the-air update that beta serves and only main's CI can sign ([ADR 0041](docs/adr/0041-over-the-air-updates-signed-by-main.md)). Native builds reach them through TestFlight and Play internal: Calder builds those after a push to main that changes the native fingerprint, and once a night when the app's files changed, so testers are a day behind at most if updates break.

## Where code lives

| Path                          | Owns                                                                                                                                                                  | Must not                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `apps/app`                    | Expo Router routes, features wired to live queries, the SQLite drivers, installing native crypto for `packages/e2ee`, keychain access                                 | contain domain rules                                                    |
| `apps/web`                    | Landing and legal pages through react-native-web, the console SPA                                                                                                     | import `packages/sync`                                                  |
| `apps/server`                 | The four commands (`serve`, `prepare`, `console`, `verify`), HTTP routes, RPC handlers, Better Auth, Drizzle schema and migrations, jobs, school profiles, the import | contain native addons or Expo packages                                  |
| `packages/core`               | The domain: row tables, mutators, membership rules, the School row's rule fields, refusal tags, civil time                                                            | import React, React Native, Expo, `node:*` or the sync client or server |
| `packages/sync`               | The engine. Root: definition API, `Tx`, wire protocol, `Textless`. `./client`, `./server`, `./lab` (the Sync Lab's transport), `./testing` (tests' PostgreSQL 18)     | let `client` import `server` or the reverse                             |
| `packages/e2ee`               | Envelopes, key boxes, signatures, recovery and pairing over a `CryptoSuite` service                                                                                   | store anything or open a connection                                     |
| `packages/api`                | Effect RPC groups and schemas outside sync                                                                                                                            | hold handlers                                                           |
| `packages/ui`                 | Design tokens, fonts, icons, domain-free components                                                                                                                   | know a domain type                                                      |
| `packages/domain-ui`          | Dumb components shared by the app and the landing page: rows and callbacks in                                                                                         | read SQLite or the sync engine                                          |
| `deploy/`, `.calder/`, `nix/` | The Alchemy stack, CI, bundle derivations and checks                                                                                                                  |                                                                         |
| `tools/oxlint/`               | Local lint plugins                                                                                                                                                    |                                                                         |
| `tools/check-changed/`        | `vp run check:changed`: the checks for the files one change touches                                                                                                   |                                                                         |
| `tools/test-comparisons/`     | What `expect` and `assert` read in a date, a `Redacted` and a tagged error. Every Vitest project loads it as a setup file                                             |                                                                         |

## Architecture

[The atlas](docs/architecture/atlas.html) is the map of modules, their boundaries and the data flows between them, drawn from the code on `main`. Read it before you add a module or move a responsibility. It is one self-contained page whose boxes, arrows and walkthroughs are data in its script.

- A PR that adds a module, moves a responsibility, or adds or removes an arrow updates the atlas in the same PR. `vp run check:atlas` fails when the atlas names a path the tree lacks, or when two entries of its `INFO` map sit on neighbouring lines: the blank line between them lets two PRs change neighbouring boxes and still merge.
- One job per module, its logic in one place, dependencies in the atlas's direction. A dependency against that direction, logic duplicated across modules, or a module doing two jobs is a review finding.

## Taste

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb.
- Inferred types over annotations. `any` is the enemy.
- Effect Schema parses every boundary: HTTP, RPC, environment, storage, JSON.
- Errors are tagged values in Effect's error channel. Defects use `Effect.die`. `Option` means absence, never a failed parse.
- Ids and timestamps reach a mutator as arguments. Civil time follows [ADR 0001](docs/adr/0001-model-civil-time-explicitly.md).
- Data and subscriptions belong in atoms, navigation and selection in the router, drafts in locally persisted atoms. React's state, effect and memoization hooks may only be called in an exported `use…` hook with a doc comment (`schnau/no-ad-hoc-state-or-effects`).
- Platform differences live in `infra/` adapters, `ui/` components, `app/` routes and `.web.tsx` or `.native.tsx` files. Feature code gets them through an injected service or a documented hook (`studienbuch/no-global-process-runtime`).
- Comments state a reason the code can't show, describe how a function is used, and move with the code.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.

## Lint

`vp check` enforces most rules of this codebase through oxlint with type information. `vite.config.ts` extends `@schnau/oxlint`, the preset our TypeScript repositories share, which brings the Effect presets, anti-slop and the `schnau/` rules: no throwing, the module shape, directory names, deterministic tests, `Effect.fn` and `catchTags`, APIs Hermes lacks, platform files that share their twin's extension, comments of at most four lines, no em dashes in copy, constant log messages, and a reason on every suppression and every rule turned off. Our plugin in `tools/oxlint/` adds the `studienbuch/` rules only this codebase needs: package boundaries, mutator purity, effect atoms that run on a runtime, baked-in origins, no platform reads in feature code, no React Native APIs that react-native-web lacks in code that runs on the web, time zones written out only in core, and margins, paddings and gaps from the spacing tokens. Many of its rules come from T3 Code (MIT, `tools/T3CODE-LICENSE`). When a rule fights a real need, change the rule in its own PR rather than suppressing it in passing: a `schnau/` rule in the preset's repository (its `package.json` names it), a `studienbuch/` rule here. A convention a lint rule can check gets that rule in the PR that sets it, in `tools/oxlint/` or, when every repository shares the convention, in the preset.

A rule is one file in `tools/oxlint/studienbuch/rules/`, named after the rule. It exports the rule as `rule`, and `export const scope` says where it runs; without one it runs everywhere. The plugin loads every file there, and `vite.config.ts` turns each rule on from its scope, so a new rule edits no shared file. Its fixture goes in `tools/oxlint/fixtures/`, where every import is untyped and needs no declaration.

## Effect

- `effect` and every `@effect/*` sit at one exact version in the catalog and move together. Most modules we use are marked unstable and change in patch releases, so read the changelog on every bump.
- Lean on Effect. Before you write schema, errors, layers, config, concurrency, lifecycle, scheduling, streams, SQL, RPC, HTTP, caching, testing or tracing code by hand, find the Effect module that does it and use that. A hand-rolled equivalent of an Effect module is a review finding.
- The installed package source is the authority on exact behavior. `~/context/effect-ts-effect` (checked out at the pinned tag) and `~/context/effect-ts-website` hold upstream source and docs. Check APIs there rather than from memory or another release.

## Directory naming

A directory name answers **why this code exists**, never **what kind of file it is**. There are two reasons to exist: the problem (domain) or a technology choice (infrastructure). The top level of every app and package makes which one visible. The test: swap the technology, which directories change? Change the product, which change? A directory that would change for both is misnamed.

Apps use:

```
src/routes/ | src/app/   delivery surface, shaped by the framework
src/features/            domain, one directory per domain area
src/domain-ui/           UI that knows the domain, used by this app only
src/ui/                  design system pieces used by this app only
src/infra/               exists because of a technology choice
```

In packages, top-level files are the entry points named in `package.json`; everything else is a directory named for a domain question.

## Reference repos

- The old tree: the `legacy-2026-10` bookmark. Read a file with `jj file show -r legacy-2026-10 <path>`.
- T3 Code (`~/context/pingdotgg-t3code`): the primary reference for client and server structure and Effect-heavy architecture. Studienbuch needs a stronger offline story than T3 Code has.
- The legacy Flutter app, in production today, is the visual and behavioral reference for the app: `~/Code/Studienbuch-legacy/apps/flutter`, with an older copy in `~/context/studienbuch-archive/Stubu-legacy-flutter/apps/flutter`. The legacy React Native app (`~/context/studienbuch-archive/Studienbuch-Legacy/packages/app-mobile`) is the secondary reference. `docs/product/legacy-behavior/` records what they teach.
- Sync: Groundswell (`~/context/schnau-dev-Groundswell`) and LiveStore (`~/context/livestorejs-livestore`) as comparison points before inventing an abstraction.
- WebUntis: `@schnau/webuntis-api` in `~/Code/webuntis-api`.
- History only, never authoritative: `~/context/studienbuch-history/2026-04-02-b325561` and `~/context/studienbuch-archive` (`expo-54`, `native-release`, `Experiments`).
