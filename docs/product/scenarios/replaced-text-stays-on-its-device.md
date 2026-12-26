# Keep a text that a change on another device replaced

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When two devices change the same text and one of them was offline, the change that arrives last
wins. The device that made it keeps the other text on a card, which no student saw there before,
until the student takes it or lets it go. Nothing waits for that decision.

The same holds for a homework, a grade or an absence deleted before the student saw a change to it,
also one that came in while they were asked whether to delete it. Its card shows the texts, the
signatures and the photos, and brings the entry back with them.

## Example

Given devices A and B are signed in as the same student and show the same homework
And device B is offline
When the student changes the homework's description on both devices
And device B reconnects
Then both devices show the description from device B
And device B shows a card with the description from device A
When the student takes the other text on device B
Then both devices show the description from device A, and the card is gone

Given device B asks whether to delete the homework
When a new description from device A arrives before the student answers "Löschen"
Then device B shows a card "Gelöscht: …" with that description, and "Wiederherstellen" brings it back
When device B deletes the homework offline while device A adds a photo
Then the card shows that photo, and "Wiederherstellen" brings the homework back with it

## Evidence contract

| Outcome                                | Executable evidence                                                   |
| -------------------------------------- | --------------------------------------------------------------------- |
| The last change wins on both devices   | Device A shows device B's description once device B reconnects        |
| The other text stays where it was lost | Device B shows the card "Beschreibung: …" with device A's description |
| The card is only there                 | Device A shows no such card                                           |
| Taking it brings it back everywhere    | Device A shows its own description again, and device B's card is gone |
| A delete keeps what was not seen       | Device B shows the card "Gelöscht: …" with the text, then the photo   |
| A deleted homework comes back whole    | Both devices show the homework with its photo again                   |

## State

Initial state: Devices A and B share a signed-in student with one homework, device B offline
Final state: The homework with device A's description on both devices, and no card
Side effects: None beyond the run's own school and account

## Sources

- [ADR 0060](../../adr/0060-a-text-nobody-saw-stays-on-the-device-that-replaced-it.md)
- `offline-task-survives-and-converges.md`, the same two devices for a new entry
