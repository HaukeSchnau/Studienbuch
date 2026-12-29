# Reviewing a pull request

What a reviewer agent checks in a Studienbuch PR, beyond what `vp check` and CI already prove. AGENTS.md holds the rules for writing the code. This file lists what lint and CI can't check. When a rule moves, change both.

CI (`.calder/ci.ts`) runs format, lint, knip, the atlas's path check, a typecheck of every project, every test (the app's browser tests in headless Chromium and Firefox, those that need PostgreSQL against a real PostgreSQL 18) and the flake checks, over the whole repository. A pull request that changes what goes into the app also bundles it for iOS and Android. A PR's preview deploys before they finish, so a preview that works says nothing about the checks; read their status in Calder's comment.

## Reporting

- A finding names the file and line, the input or sequence that breaks it, and what the user, device or operator then sees. Without a failing scenario it is a question, so label it as one.
- Put harm first: leaked plaintext or lost data, then a broken old client or deploy, then wrong behavior, then missing proof.
- Read the PR against AGENTS.md's "Hit every surface". The PR says which entries applied. An entry that applies and goes unmentioned is a finding.

## What not to report

- What lint and the type checker enforce, as AGENTS.md's "Lint" section lists. A green `vp check` or CI lint run means those held. When a rule fights a real need, say so in a note; the rule changes in its own PR.
- Style and naming preferences with no failure behind them.
- Tests that AGENTS.md's "Verifying" leaves out. See [Tests](#tests).
- Same-user isolation of credentials outside Calder on m1 and the build boxes. See [Trust model](#trust-model).

## Trust model

m1 and the build boxes, which run Calder jobs and Nix builds, run only code Hauke trusts, so their jobs run as his user on purpose (D62). Skip findings that a job there can reach credentials outside Calder that the same user holds, such as the login keychain.

Still report:

- A step that gets a secret it doesn't need. App Store and Play keys reach only the TestFlight and store steps (D57).
- Any change that lets untrusted code run on m1 or a build box, such as a job that builds a fork's PR or a PR from the GitHub mirror.

srv-2 is different. Previews, beta and later prod share it, and separate users, database roles, credential directories and memory limits keep them apart (D33). A change that lets a preview reach beta's data or credentials is a finding.

## Architecture and Effect

AGENTS.md's "Architecture" and "Effect" sections hold the rules. `studienbuch/import-boundaries` enforces the package boundaries it knows, and `vp run check:atlas` proves only that the paths and ADR numbers the atlas names exist, and that no two ADRs share a number. Review checks the rest:

- Read the diff's new imports against the [atlas](../architecture/atlas.html). A dependency the atlas doesn't draw, or one that points against its direction, is a finding.
- A PR that adds a module, moves a responsibility or adds a data flow and leaves the atlas as it was is a finding. So is a box or arrow the atlas still draws after the PR removed its code.
- Logic that already lives in another module, copied or reimplemented beside it, is a finding. Name the module that owns it.
- A module that takes on a second job, such as a feature that also decodes a wire format or a route handler that holds a domain rule, is a finding. Name where the second job belongs.
- Code that does by hand what an Effect module does is a finding: a hand-written validator instead of `Schema`, a retry loop instead of `Schedule`, polling instead of `Stream`, a memo map instead of `Cache` or `RcMap`, cleanup in `finally` instead of a `Scope`. Name the module and check it in the installed source. In `apps/server` and `packages/{core,sync,e2ee,api}` the effect-native lint preset already covers `console`, `process.env`, timers and `JSON.parse`.
- A value cached in a closure and filled after a `yield*` lets two fibers both miss and both fill it. Use `SynchronizedRef.modifyEffect` or a `Semaphore`.
- A hand-made reference-counted `Map`, a registry of waiting `Deferred`s, or a `Map` that a fiber sweeps on a timer is a finding. `RcMap` shares one resource per key while anyone holds it, `PubSub` with `Stream.filter` wakes waiters, and `Cache` with a `timeToLive` expires entries, as in `packages/sync/src/server/{Connections,Revocations,Tickets}.ts`. An expired entry only hides: it leaves when it is read again or the capacity pushes it out. A `Cache` that replaces a swept `Map`, is never read and has no capacity grows forever, which is why Revocations caps at 10,000 and `Tickets.issue` reads every entry.
- A read and a removal that must happen once, split across two effects, let another fiber run between them, because a fiber yields after a budget of operations. `Cache.invalidateWhen` removes an entry only for the fiber whose read is still current, as `Tickets.redeem` spends a ticket.
- A `_tag` comparison on a broad type, such as `unknown` or another module's error union, keeps compiling when the tag is renamed and never matches again. Use `Schema.is` or `catchTags`. A `switch` on `_tag` over a closed union is fine, because the type checker proves it exhaustive.
- A convention the PR sets that a lint rule could keep, with no rule in `tools/oxlint/`, is a finding.

## Sync and conformance

- Every synced row lives in exactly one space, and membership is the only read rule. A read path that filters on anything else is a finding.
- Only the server writes School and Course spaces. A client mutator that touches them is a finding.
- A mutator writes only readable or only encrypted tables, takes ids and timestamps as arguments, and refuses with a typed `Refusal` that the device shows as "Nicht übernommen".
- A refused command still advances the device's last mutation id, and its refusal reaches the device that sent it. Mutation ids per device stay gapless.
- A device's view is its base rows plus a replay of its outbox. Base rows hold server state only, so code that writes an optimistic result into them breaks convergence.
- A change to `Tx`, `CanonicalJson` or an engine adapter needs a hand-written case in `packages/sync/src/conformance/Cases.ts`. The conformance test runs it on sqlite-wasm, sqlite-node, PGlite and PostgreSQL 18 and writes the outcomes to `cases.jsonl`. A changed outcome on an existing line changes stored data, and the PR has to explain it.
- Engine SQL stays within SQLite 3.50, the oldest build (ADR 0013).

## Encryption and secrets

- Grades, absences, homework, signatures, photos and the display name exist in plaintext only on devices. Check every new log line, span attribute, error message, refusal, command log entry and blob: they carry ids, tags and ciphertext. An error that keeps a decoded row as its cause leaks it.
- A row's photos are named in its content and listed in its envelope. Only the list decides who downloads a photo and when its file goes, so a path that deletes rows or spaces without `Blobs.leave`, or writes an envelope without its list, keeps a file past the 35 days the privacy notice gives, or loses one.
- The server checks an encrypted write's membership, key epoch, base version and signatures without reading it, and never runs its mutator. The write is a compare-and-swap on the row version.
- The envelope has a version byte and every box a suite id. A new algorithm is a new suite id, not a migration, and fields inside the ciphertext change additively, like row JSON. A format change ships with test vectors.
- Demo accounts are the only accounts whose root key the server can derive, and no user-facing call can mark an account as demo.
- A device accepts a recovered root key only after the wrapper's signed statement, its anchor and every link of the key chain verify.
- Secrets come from an environment variable or its `<NAME>_FILE` (ADR 0004), are read as `Config.Redacted`, and stay out of the repository, fixtures, logs and `EXPO_PUBLIC_*`. Real names and real student data stay out of fixtures too.

## Deploy order and rollback

- On `main` the server deploys first. OTA, TestFlight and Play follow once readiness reports the new revision. The app one release back must keep working against the new server: RPC schemas and stored row JSON change additively, a breaking row change gets a new table name, and commands travel as `name@version` with pure upgrade chains kept for 12 months.
- A command newer than the server knows gets `Retry`, not a refusal, because it means a rollout race.
- A rollback runs the previous server on the new schema. `serve` accepts a schema ahead of the code and stops on one behind it, so the previous release has to work with every migration the PR adds.
- When `prepare` fails, the old version keeps serving. Everything `prepare` does, the demo school seed included, must be safe to run again.
- A new environment variable joins the runtime contract (ADR 0004). `STUDIENBUCH_ENVIRONMENT` gates development features and nothing else, and one web build serves every preview, beta and prod.

## Migrations

- drizzle-kit generates the server's migrations from the Drizzle declarations (`vp run db:generate` in `apps/server`). A hand-written or hand-edited statement is a finding; a comment, such as a backfill's reason or a contract marker, is not.
- An applied migration never changes. The runner checks hashes and stops `prepare` on a mismatch (`apps/server/src/infra/database/Migrations.ts`). A preview starts over instead, because it holds only the demo school.
- A new migration sorts after main's newest and was generated on top of it. CI's `quick-checks` task checks both against main on Tangled (its `migrations` part). `vp run migrations:rebase` regenerates a branch's migrations after a rebase; a renamed folder keeps a forked snapshot chain.
- Migrations expand, then contract ([migrations.md](migrations.md)), because a rollback runs the previous release on the new schema. The same check flags a statement that drops or tightens a table main already has, unless a `-- contract: #<n>` comment names a pull request deployed to beta. Check that pull request really stopped reading and writing what the statement removes.
- Effect's `cluster_*` tables migrate themselves and stay out of drizzle-kit.
- Device migrations come from drizzle-kit too. A phone may skip releases and sit offline for weeks, so its migrations run from any older schema and keep the outbox. They only expand, with no contract marker, because a rollback opens the database with an older build that runs none of them, and they hold no view or row-table index: each build makes those at open ([migrations.md](migrations.md), "Device migrations").

## Leases and races

- Calder holds the project's deploy lease, latest wins, and `Fleet.Service` sends its fence, which the host refuses when it is lower. A deploy step in `.calder/` or `deploy/` that runs outside the lease or drops the fence lets an older revision overwrite a newer one.
- `prepare` migrates under an advisory lock, because a retry and a second instance can run it at once.
- Jobs run through `ClusterCron` on a `SingleRunner` (ADR 0011). Runs never overlap and missed runs catch up in order, so a job has to cope with several runs back to back after downtime.
- On the web, one tab owns a device's database through a Web Lock taken before the SQLite worker starts (ADR 0014). Code that opens the device database without it leaves a second tab waiting forever.
- On the server, a space's version is bumped under a row lock, so version order equals commit order. A pull reads in one `REPEATABLE READ` snapshot, and the last mutation id never leads the rows. A change to push or pull needs a concurrency test on real PostgreSQL 18, as in `packages/sync/src/server/PostgresTx.test.ts`.
- `serve`'s and Better Auth's pools bound every lock wait, statement and idle gap in a transaction (`Database.limits`), so a push behind a held lock answers `Retry` instead of hanging. A transaction that waits for a publish, or for Better Auth's own pool, calls `Database.waitLonger` first, before it locks anything others wait for; the pool's limits stay.
- Signing up, confirming, admitting and deleting an account take the school, account, reservation and code locks in the order of [sign-up-locks.md](sign-up-locks.md), and write a sign-up row only under its reservation's lock. A path that takes one out of that order is a finding, even when no test shows the cycle yet.
- A race fix comes with a test that fails without it. The test awaits a `Deferred` or a `Queue`, or drives the `TestClock`. When the race sits between two effects of one fiber, the test runs both sides under each small `Scheduler.MaxOpsBeforeYield` budget from 6 up, as in `packages/sync/src/server/Tickets.test.ts`. Budgets 1 and 2 livelock Effect's scheduler.

## Offline

- Screens read local SQLite and never wait for the network. A screen that waits for an RPC before it shows local data is a finding.
- A write lands in the local database and the outbox in one transaction and shows at once. A write that goes straight to an RPC, or shows only after the server answers, breaks offline.
- A refusal stays on screen with its reason.
- The change survives a restart and converges after reconnecting, and two devices (`?device=a` and `?device=b`) end in the same state. The scenario contracts in `docs/product/scenarios/` describe these journeys, such as `offline-absence-survives-and-converges.md`.

## The hooks rule

`schnau/no-ad-hoc-state-or-effects` allows React's state, effect and memoization hooks only in an exported `use…` hook with a doc comment. Lint checks where they are called. Review checks the rest:

- State lives in its home: domain data in SQLite through live-query atoms, navigation and selection in the router, drafts in persisted atoms. A custom hook that copies any of these into `useState` is a finding.
- The doc comment states the hook's purpose and contract. A hook that exists only to hold one component's `useEffect` is a finding, because its state belongs in one of the homes above.
- A suppression of the rule names a real reason, such as a React Compiler bailout.
- The React Compiler memoizes. A handler that needs one identity uses `useStableCallback` from `@stu/ui`, not `useCallback`.

## Design against the mocks

- Variant B (D46): the operating system draws navigation, the tab bar, toolbar buttons, sheets, menus, pickers and alerts. Studienbuch draws the content with tokens from `packages/ui`. The one exception is Android's tab bar, which is ours (`BarTabs`), because Material's can't move its highlight from tab to tab (D147). Any other custom chrome on iOS or Android is a finding. On the web we draw the chrome too, from the same tokens.
- Compare the PR's screenshots with the B boards of the [design mocks](https://files.schnau.dev/html/studienbuch-roadmap/design/mocks/index.html?board=today-B) (`today-B`, `week-B`, `grades-B`) and with the legacy Flutter app, which is the behavioral reference.
- Colors, radii and type come from tokens, as spacing does; lint checks margins, paddings and gaps. Content uses Nunito and native chrome the system font (D47). Android uses our static colors, not the wallpaper's (D48). Subject colors come from the curated palette by subject (D49).
- Text scales with the system font size. A dense layout switches at large sizes instead of shrinking or clipping, as the week grid does.
- A visible change shows light and dark mode (D51), links its preview, and has before and after screenshots.

## Sentences

- List every sentence the PR adds, and every one whose condition it changes. For each, name each case that shows it and each screen it shows on. A case it is false in is a finding, and so is a screen it doesn't fit, such as advice to use a button that isn't there.
- One text for several causes names all of them or none. A fallback names no cause.
- What the device can't know, the sentence doesn't claim.

## Tests

- Ask for a missing test only when it would catch a real regression in what AGENTS.md's "Verifying" lists: the sync engine, encryption formats and key handling, migrations, import parsing and projection, school rules, auth and membership guards, and the logic a bug fix changed.
- Don't ask for one assertion per constant, label, copy text or `switch` case, for a smoke run, or for a test that mirrors mock calls.
- Flag a new test that breaks those rules and name the fix: fold it into the existing case or table, delete it, or keep it at one layer.
- A logic, data, state or protocol fix needs a test that fails without it. A visual fix needs before and after screenshots and no test, so don't ask for one.

