# Use one tab per device

Status: accepted
Platforms: Web
Confidence: established

## Rule

One tab of a browser runs Studienbuch at a time. Every other tab says that it is open elsewhere, and
"Hier verwenden" moves it there. A tab says so only while another one really has it: once that one is
closed, a reload opens the app again. A tab that is reloaded never takes itself for a second one.

## Example

Given Studienbuch is open in a tab
When the student opens it in a second tab and presses "Hier verwenden"
Then the second tab shows the app, and the first says that Studienbuch is open in another tab
And once the second tab is closed, reloading the first shows the app there

## Evidence contract

| Outcome                    | Executable evidence                                                              |
| -------------------------- | -------------------------------------------------------------------------------- |
| A second tab says so       | It shows "Studienbuch ist in einem anderen Tab geöffnet." and "Hier verwenden"   |
| "Hier verwenden" moves it  | The second tab shows the app, and the first one the sentence                     |
| It ends with the other tab | After the second tab is closed, the first one shows the app when it is reloaded  |
| A reload is no second tab  | A tab whose page before still holds the device waits up to a second and opens it |

## State

Initial state: A browser with Studienbuch open in one tab
Final state: The same device's data, open in the first tab again
Side effects: None

## Sources

- `apps/app/src/infra/device/TabOwner.ts`
- `docs/adr/0014-one-owner-tab-per-device-on-the-web.md`
