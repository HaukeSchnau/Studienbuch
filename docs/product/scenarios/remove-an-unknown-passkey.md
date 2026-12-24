# Remove a passkey a lost device added

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Removing another device in Geräte und Schlüssel shows, before anything goes, every way into the
notebook that would keep working, and marks what the removed device added. A passkey the student
ticks there goes with the device in the same step: it no longer signs in and no longer opens the
notebook, while the Notfallkarte opens what was written before and after.

## Example

Given devices A and B are signed in as the same student, a homework entry is in the notebook, and
device B added a passkey
When the student removes device B in Geräte und Schlüssel on device A and ticks that passkey
Then device A says it is done
When the student adds another homework entry on device A
Then device B says it was removed from the account
And signing in on device B with that passkey is refused
When the student signs in on device B with the Notfallkarte
Then device B shows both homework entries

## Evidence contract

| Outcome                                 | Executable evidence                                          |
| --------------------------------------- | ------------------------------------------------------------ |
| The review step marks what B added      | Device A shows "Auf dem … verbunden" with the passkey        |
| The ticked passkey goes with the device | "… und 1 weitere entfernen" ends on "Erledigt"               |
| The removed passkey no longer signs in  | Device B shows "Diesen Passkey kennt Studienbuch nicht mehr" |
| The card opens the renewed notebook     | Device B lists the entries from before and after the removal |

## State

Initial state: Devices A and B share a signed-in student; device B holds a passkey with PRF
Final state: Device A signed in; device B signed in again with the Notfallkarte
Side effects: None beyond the run's own school and account

## Sources

- `roadmap/design/ways-in.md`, sections 1 to 3, and ADR 0043
- `remove-a-lost-device.md`
