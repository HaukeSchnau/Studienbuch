# E2E scenarios

`apps/e2e` drives the web app in headless Chromium through Playwright. Each test implements one
contract in `docs/product/scenarios/` and carries its name: `create-task-with-required-details.md`
becomes `src/scenarios/create-task-with-required-details.e2e.ts`. The test's doc comment names the
evidence rows it checks, so a row nobody checks yet is easy to see. A test of a technical promise,
such as the landing page keeping its prerendered markup, has no contract and says so.

## Running

```sh
cd apps/e2e
E2E_ORIGIN=https://pr-<n>.studienbuch.schnau.dev vp run e2e
E2E_ORIGIN=$(dev-url) vp run e2e create-task   # one file, against this worktree's dev instance
```

`E2E_ORIGIN` is any server that answers the `Dev` RPCs: a preview or a dev instance. A dev instance
serves the app from Metro, which devenv starts only on request
(`devenv processes start app && devenv processes wait`); until then the run stops before its first
scenario and names that command. Metro serves no service worker, so `Device.restartOffline` fails
there at once; run those scenarios against a preview. Keep to one worker on shared hosts, which the
config already does. On failure, `test-results/` holds each test's trace, its error context and a
screenshot of every page it had open; a passing test leaves nothing there.

CI runs the suite as `e2e` once a pull request's preview reports its revision (`.calder/ci.ts`).
It runs on one of Calder's agents in the pull request's sandbox, which reaches the previews through
Calder's egress proxy (the task's `reach`, which fleet's project config covers); Playwright takes the
proxy from `HTTPS_PROXY`. When a pull request gets no preview, `e2e` is skipped with it. The scenarios find buttons by their
German copy, so a pull request that renames one updates the step that presses it; its own `e2e`
run shows which.

A failed `e2e` step keeps `test-results/` as its `traces` output, linked from the step on the run's
page and in `calder status <run>`. Download a test's `trace.zip` from there and open it with
`npx playwright show-trace trace.zip`; the viewer can't fetch it from Calder's link itself. Calder
keeps it as long as the run, 30 days. It holds only the run's invented school and accounts on a
preview, whose sessions and access codes end with the preview's database.

## Adding a scenario

1. Pick the contract and read its evidence table. If none states the rule, write the contract first
   (`TEMPLATE.md`), since the test follows it and not the other way round.
2. Start from `RunSchool.test`, which hands every test `school`: a fresh school with three
   required courses (Deutsch, Englisch, Mathematik) and an access code for any number of students.
   Never use the demo school's rows or a persona's notebook; another run may change them.
3. Reuse the steps in `src/student/`, `src/homework/` and `src/device/`, and add a module next to
   them for a new area rather than repeating locators in tests. Find elements as the screen reader does
   (`getByRole`, `getByLabel`, the German copy), because the app sets no test ids.
4. A second device is a second browser context (`browser.newContext`), so one can be offline while
   the other stays online. `Device.restartOffline` ends a device's app and starts it again
   without network.
5. Wait on what the student sees (`expect(...).toBeVisible()`, `toHaveCount`), never on time.
6. Run it against a preview, then break the behavior it guards once and watch it fail.
