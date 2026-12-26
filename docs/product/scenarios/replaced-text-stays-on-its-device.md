# Keep a text that a change on another device replaced

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When two devices change the same text and one of them was offline, the change that arrives last
wins. The device that made it keeps the other text on a card, which no student saw there before,
until the student takes it or lets it go. Nothing waits for that decision.

## Example

Given devices A and B are signed in as the same student and show the same homework
And device B is offline
When the student changes the homework's description on both devices
And device B reconnects
Then both devices show the description from device B
And device B shows a card with the description from device A
When the student takes the other text on device B
Then both devices show the description from device A, and the card is gone

## Evidence contract

| Outcome                                | Executable evidence                                                   |
| -------------------------------------- | --------------------------------------------------------------------- |
| The last change wins on both devices   | Device A shows device B's description once device B reconnects        |
| The other text stays where it was lost | Device B shows the card "Beschreibung: …" with device A's description |
| The card is only there                 | Device A shows no such card                                           |
| Taking it brings it back everywhere    | Device A shows its own description again, and device B's card is gone |

## State

Initial state: Devices A and B share a signed-in student with one homework, device B offline
Final state: The homework with device A's description on both devices, and no card
Side effects: None beyond the run's own school and account

## Sources

- [ADR 0060](../../adr/0060-a-text-nobody-saw-stays-on-the-device-that-replaced-it.md)
- `offline-task-survives-and-converges.md`, the same two devices for a new entry
