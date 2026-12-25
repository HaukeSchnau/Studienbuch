# Add an email address to an account later

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A student who signed up with a Notfallkarte or a passkey alone can add an email address in Profil,
under "Konto", whenever they like. A code mailed to it and a password confirm it in one step, after
a sign-in of the last ten minutes. From then on the address and its password sign in too, "Passwort
vergessen" gets the student back into the account, and the warning before an unused account is
deleted reaches them by mail. The address never opens the notebook: after a reset it stays locked
until the Notfallkarte, a passkey or a paired device opens it. The Notfallkarte keeps signing in and
keeps confirming a sign-in ("Kurz bestätigen"), with an address as without one.

Until the code confirms it, the account stays as it was. The step waits on the device through a lost
connection and a restart, without the password, and in memory only on a public computer. The same
screen changes the address, which stays until the new one is confirmed, and takes it off again, with
its password, as long as a passkey or a Notfallkarte still signs in. The old address gets one notice
either way. Adding, changing and removing need the network and end no session. Another device of the
account shows the address the next time Profil opens there.

The Notfallkarte of an account that signed up with an address opens the notebook and signs in
nowhere. Without the address it would reach no account, so taking the address off makes a new card
that does both, in the same go: one question, the new card, typing it back, and the address goes.
Until the student typed it back, the old card and the address stay as they are; from then on the new
card opens and signs in, whether or not the address went yet, and the old one is worth nothing.
Coming back after a stop asks only for what is left. An account without a card whose passkey opens the
notebook takes the address off without one, after the question said that the passkey is then the only
way back. Without such a passkey, a Notfallkarte comes first there too.

## Example

Given an account made with a Notfallkarte alone, signed in on device A, with its name set
When the student adds an address in Profil, restarts the app before typing the code, and confirms it
with the mailed code and a password
Then Profil shows the address on device A
When the student has lost the card and sets a new password on device B with "Passwort vergessen"
Then device B is signed in to the account and its notebook is locked
When the student finds the card and signs in with it on device C
Then device C greets the student by name, and Profil shows the address there
When the student removes the address on device C
Then the address and its password sign in nowhere, and the card still does

## Evidence contract

| Outcome                              | Executable evidence                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| The code confirms the address        | Profil's row reads the address, and "Wartet auf den Code" before                        |
| The wait survives a restart          | After a restart, the screen asks for the code sent before and for the password          |
| A wrong code changes nothing         | "Der Code stimmt nicht. Schau, ob es der neueste ist.", and the right one still works   |
| Another account's address is refused | Its owner gets a notice instead of a code                                               |
| The address recovers the login only  | After "Passwort vergessen", the account is signed in and "Dein Notizbuch ist gesperrt"  |
| The card keeps signing in            | The card signs in and opens the notebook after the address was added, and after a reset |
| The card keeps confirming            | "Kurz bestätigen" offers the Notfallkarte beside the password                           |
| Removal takes the password along     | The address and the last password answer "E-Mail-Adresse oder Passwort stimmt nicht."   |
| The last way in stays                | An account with neither a passkey nor a card keeps its address and hears why            |
| No card is stranded                  | An email account's card is replaced before the address goes, and the new one signs in   |
| A stop strands nobody                | Left before the read-back, the old card works; left after it, only the removal is asked |
| Offline changes nothing              | Each step says it needs a connection and keeps what was typed                           |

## State

Initial state: An account without an address, its Notfallkarte saved, and a school's access code
Final state: The account without an address again; device C signed in
Side effects: Mail to the run's own addresses, which a preview keeps instead of sending

## Sources

- `docs/adr/0050-an-address-added-later-comes-with-a-password-and-the-card-keeps-signing-in.md`
- Hauke's decisions D97, D132 (who may remove an address) and D133 (one row in Profil, no prompt)
