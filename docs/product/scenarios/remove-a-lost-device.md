# Remove a lost device from another one

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Geräte in Profil lists every device signed in to the student's account. Removing another device
signs it out at once. The removed device keeps working offline, and wipes what the account left on
it as soon as it reaches the server again, then says why. A device removed by mistake signs in
again and opens the notebook with the Notfallkarte or a passkey.

## Example

Given devices A and B are signed in as the same student and device B is offline
When the student removes device B in Geräte on device A
Then device A no longer lists device B, and device B still shows the notebook
When device B reconnects
Then device B says it was removed from the account and offers the start
When the student signs in on device B with the Notfallkarte
Then device B shows the notebook again

## Evidence contract

| Outcome                               | Executable evidence                                                          |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Removal signs the other device out    | Device A's Geräte lists no other device after "Entfernen"                    |
| An offline device keeps working       | Device B still shows the overview while offline                              |
| The removed device wipes and says why | Device B shows "Dieses Gerät wurde auf einem anderen Gerät … entfernt"       |
| A removal by mistake has a way back   | Device B signs in with the Notfallkarte and greets the student by name again |

## State

Initial state: Devices A and B share a signed-in student, device B offline
Final state: Device A signed in; device B signed in again with the Notfallkarte
Side effects: None beyond the run's own school and account

## Sources

- `recovery.md`, "Lost device", and ADR 0039
- AGENTS.md, "Hit every surface" (offline, two devices, reverse states)
