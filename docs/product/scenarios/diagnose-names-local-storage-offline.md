# Diagnose names the local storage offline

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Diagnose reports the state of the device's local database whether or not the device has network.
A device that lost the network after it started reads Diagnose without fetching anything, including
in a browser tab that holds no offline copy of the app, such as a first start or a dev instance.

## Example

Given a signed-in student whose app started online, in a tab without an offline copy of the app
When the network is gone and the student opens Profil, then Diagnose
Then the Speicher line names the SQLite build in the browser
And it doesn't say the storage is unavailable

## Evidence contract

| Outcome                                                       | Executable evidence                                |
| ------------------------------------------------------------- | -------------------------------------------------- |
| `STORAGE_NAMED_OFFLINE`: the local database is described      | The text `SQLite <version> im Browser` is visible  |
| `NO_FALSE_FAILURE`: offline isn't reported as a storage fault | The text `Nicht verfügbar` is absent from Diagnose |

## State

Initial state: A configured student of the run's school, signed in online, service workers blocked
Final state: The device is offline with Diagnose open; its data is unchanged
Side effects: The storage check's start counter rises by one

## Sources

- `app:apps/app/src/features/diagnostics/DiagnosticsScreen.tsx`
- `app:apps/app/src/features/diagnostics/DeviceStorage.ts`
