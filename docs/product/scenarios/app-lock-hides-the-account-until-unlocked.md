# The app lock hides the account until the owner unlocks

Status: accepted
Platforms: Android, iOS
Confidence: corroborated

## Rule

"App-Sperre" on Profil is off until the student turns it on, on this device only. Turning it on or
off asks for Face ID, a fingerprint or face, or the device's screen lock first. While it is on, the
app asks the same at every start and when it comes back after more than a minute away, and until
the owner confirms it shows no tab, route or sheet of the account: only a closed notebook without a
name. A failed try shakes its lock and says why; a cancelled one says nothing. The app switcher's picture
of it shows nothing either; before Android 13 that also blocks screenshots while the lock is on. A device without a screen lock can't turn it on, and a locked app on a
device whose screen lock was removed says so. A student who can't unlock signs out from the lock
screen, after the usual question about what signing out loses. The lock is no key: the notebook's
encryption doesn't change. Browsers offer no app lock and show no switch.

## Example

Given a student with the app lock on
When the app starts again
Then it shows "Studienbuch ist gesperrt" and asks for Face ID
And after Face ID the lock falls off, the notebook opens, and the first screen stands behind it

## Evidence contract

| Outcome                     | Executable evidence                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| Off by default              | A new account's Profil shows "App-Sperre" off                                               |
| A change asks first         | Turning it on or off opens the system's prompt, and a cancelled prompt leaves it unchanged  |
| A start asks                | After a restart with it on, only the lock screen shows until the prompt succeeds            |
| A short trip away doesn't   | Back within a minute, the app shows where the student was                                   |
| A long one does             | Back after more than a minute, the lock screen shows and asks                               |
| No screen lock, no app lock | On a device without a screen lock the switch is disabled and says to set one up             |
| The way out                 | "Abmelden" on the lock screen asks about losses and signs out, without "Notfallkarte" offer |
| The web has none            | Profil in a browser shows no "App-Sperre"                                                   |

## State

Initial state: A signed-in student of the demo school on a phone with Face ID or a fingerprint enrolled
Final state: The app lock is on for this device, or the device is signed out
Side effects: None

## Sources

- `decision:D61`, `design/recovery.md` (Decisions, 4). The legacy apps had no app lock.
