# E2E scenarios

`apps/e2e` drives the web app in headless Chromium through Playwright. Each test implements one
contract in `docs/product/scenarios/` and carries its name: `create-task-with-required-details.md`
becomes `src/scenarios/create-task-with-required-details.e2e.ts`. The test's doc comment names the
evidence rows it checks, so a row nobody checks yet is easy to see. A test of a technical promise,
such as the landing page keeping its prerendered markup, has no contract and says so.

## Running

```sh
# Against a release bundle, on a server and a database of the run's own, as CI does:
apps/e2e/test-release.sh "$(nix build --no-link --print-out-paths .#packages.x86_64-linux.bundle)"
# One file, against a server that already runs:
cd apps/e2e
E2E_ORIGIN=$(dev-url) vp run e2e create-task
E2E_ORIGIN=https://pr-<n>.studienbuch.schnau.dev vp run e2e create-task
```

`test-release.sh` passes further arguments to Playwright, such as `create-task`. It starts the bundle
with `nix/start-release.sh`, which `serverSmoke` shares, and keeps PostgreSQL's data in `/dev/shm`
(about 50 MB), so what other jobs write to the host's disk can't make a scenario wait.

`E2E_ORIGIN` is any server that answers the `Dev` RPCs: a preview or a dev instance. A dev instance
serves the app from Metro, which devenv starts only on request
(`devenv processes start app && devenv processes wait`); until then the run stops before its first
scenario and names that command. Metro serves no service worker, so `Device.restartOffline` fails
there at once; run those scenarios with `test-release.sh`. Keep to one worker on shared hosts, which
the config already does. On failure, `test-results/` holds each test's trace, its error context and a
screenshot of every page it had open; a passing test leaves nothing there.

CI runs the suite as `e2e` with `test-release.sh` (`.calder/ci.ts`), in pull requests, `calder check`
and merge trains, whether or not the pull request has a preview. It needs no network. A bundle that
passed keeps its result until the scenarios or what they import change. The scenarios find buttons by
their German copy, so a pull request that renames one updates the step that presses it; `calder check`
shows which before you push.

A failed `e2e` step keeps `test-results/` as its `traces` output, with the server's log in
`server.log`, linked from the step on the run's page and in `calder status <run>`. Download a test's
`trace.zip` from there and open it with `npx playwright show-trace trace.zip`; the viewer can't fetch
it from Calder's link itself. Calder keeps it as long as the run, 30 days. It holds only invented
accounts of a server that ended with the run.

## Adding a scenario

1. Pick the contract and read its evidence table. If none states the rule, write the contract first
   (`TEMPLATE.md`), since the test follows it and not the other way round.
2. Start from `RunSchool.test`, which hands every test `school`: a fresh school with three
   required courses (Deutsch, Englisch, Mathematik), without lessons, and an access code for any number of
   students. A scenario that needs lessons, such as for a Fehlzeit, makes its own school with
   `RunSchool.create({ lessons: true })`.
   Never use the demo school's rows or a persona's notebook; another run may change them.
3. Reuse the steps in `src/student/`, `src/homework/` and `src/device/`, and add a module next to
   them for a new area rather than repeating locators in tests. Find elements as the screen reader does
   (`getByRole`, `getByLabel`, the German copy), because the app sets no test ids.
4. A second device is a second browser context (`browser.newContext`), so one can be offline while
   the other stays online. `Device.restartOffline` ends a device's app and starts it again
   without network.
5. Wait on what the student sees (`expect(...).toBeVisible()`, `toHaveCount`), never on time.
6. Run it with `test-release.sh`, then break the behavior it guards once and watch it fail.
