# Remove a lost device from another one

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Geräte und Schlüssel in Profil lists every device signed in to the student's account. Removing
another device shows what keeps working first, then signs it out at once and gives the notebook a
new key, which the Notfallkarte and the other devices the student keeps open without being
present. The passkey that confirmed the removal opens it too. The removed device keeps working offline, and wipes what the account left on it as
soon as it reaches the server again within 13 months, then says why. A device removed by mistake
signs in again and opens the notebook, old and new entries alike, with the Notfallkarte or a
passkey.

Any other passkey still signs in, but opens the notebook again only once the student used it on a
kept device. Where the notebook is locked, only devices can be
removed: they are signed out at once, and the new key follows as soon as a device with the open
notebook renews it.

## Example

Given devices A, B and C are signed in as the same student, a homework entry is in the notebook,
devices B and C are offline, and device C added an entry offline
When the student removes device B in Geräte und Schlüssel on device A, keeping everything else
Then device A no longer lists device B, and device B still shows the notebook
When the student adds another homework entry on device A
And device C reconnects
Then device C shows device A's new entry, and device A shows device C's
When device B reconnects
Then device B says it was removed from the account and offers the start
When the student signs in on device B with the Notfallkarte
Then device B shows all three homework entries

## Evidence contract

| Outcome                               | Executable evidence                                                          |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Removal signs the other device out    | Device A lists one other device after "B entfernen" in the review step       |
| An offline device keeps working       | Device B still shows the overview while offline                              |
| The removed device wipes and says why | Device B shows "Dieses Gerät wurde aus deinem Konto entfernt"                |
| A removal by mistake has a way back   | Device B signs in with the Notfallkarte and greets the student by name again |
| A device offline meanwhile catches up | Device C shows A's new entry, and A shows what C wrote offline               |
| The card opens the renewed notebook   | Device B lists the entries from before and after the removal                 |

## State

Initial state: Devices A, B and C share a signed-in student, devices B and C offline
Final state: Devices A and C signed in; device B signed in again with the Notfallkarte
Side effects: None beyond the run's own school and account

## Sources

- `recovery.md`, "Lost device" and "Renewing R after a lost phone", ADR 0039, ADR 0036 and ADR 0043
- AGENTS.md, "Hit every surface" (offline, two devices, reverse states)
