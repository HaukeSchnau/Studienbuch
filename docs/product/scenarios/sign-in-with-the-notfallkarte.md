# Sign in with the Notfallkarte

Status: accepted
Platforms: Android, iOS, Web
Confidence: corroborated

## Rule

The Notfallkarte of an account without an email address signs in on any device, a public computer
included, and opens the notebook in the same step. A mistyped code gets its answer on the device,
offline too, before anything is sent. A card the student replaced signs in nowhere: a new card
retires the old one and signs out every other device of the account, which keep their entries and
say that the sign-in ended. It does so only once the student typed the new card back ("Einmal
abtippen"). Until then the old card works everywhere and the new one nowhere, and leaving the
read-back, or losing the connection, changes nothing. "Kurz bestätigen" before a new card, a new passkey or "Konto löschen"
takes the card too. The card of an account with an email address opens the notebook only, so signing in
with it alone is refused, and the answer sends the student to their email address first and tells them
to keep the card. An account signed in on a public computer keeps its card in the tab's memory
when it signs in again there, as its first sign-in chose. The device sends its own key until the
server holds it, from whatever screen the app shows, so a renewal on another device reaches it. While the
server is too busy to answer, the app asks again by itself for about 30 seconds, and then says that
the server is busy and that nothing is lost. "Dein Notizbuch ist gesperrt" shows only once the
server answered that this device holds no key.

## Example

Given an account without an address made on `?device=a`, with its name set on the first start
When the student types the card's code on `?device=b` with "Notfallkarte" picked under "Willkommen zurück!"
Then device b greets the student by that name
And a new card on device b that the student left before typing it back changes nothing
And after a new card on device b that the student typed back, the old card is refused and device
a's sign-in has ended

## Evidence contract

| Outcome                        | Executable evidence                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| One entry signs in and unlocks | After the card, the overview greets the student and no "Dein Notizbuch ist gesperrt" shows   |
| A typo stays on the device     | Offline, a changed character answers "Da stimmt ein Zeichen nicht"                           |
| A replaced card is refused     | The old code answers "Mit dieser Karte kannst du dich nicht anmelden"                        |
| Only the read-back replaces    | Before "Einmal abtippen", the old card signs in and the new one answers as unknown           |
| Other devices are signed out   | Device a shows "Du bist auf diesem Gerät abgemeldet" and keeps its entries                   |
| A public computer works        | With "Öffentlicher Computer", the card signs in and opens the notebook                       |
| The card confirms a sign-in    | An hour after sign-in, "Notfallkarte erstellen" asks "Kurz bestätigen" and the card confirms |
| The device's key arrives       | Its first sends lost, a start straight on "Geräte und Schlüssel" says this device opens it   |
| A busy server is waited out    | The first answers "try again", and the overview greets the student without another press     |

## State

Initial state: An account without an address with a saved card, another device signed out
Final state: Both devices hold the account; after a new card, only the device that made it
Side effects: None beyond the account's own sessions

## Sources

- `docs/adr/0030-accounts-without-an-email-address.md` and Hauke's decisions D97 (Q2)
- QA issue 35: a replaced card kept working
- QA P7 (10.12.): a new card retired the old one before the student had typed it back
