# Unlock the notebook on a second device

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

An address and a password sign a second device in, but don't open the notebook: the server has no key
to it. The device shows the timetable and what it can read, says that the notebook is locked, and
offers "Entsperren". A passkey that holds the key opens it there, and so does the Notfallkarte. With a
passkey the notebook shows the student's name for a moment as it opens. The app then starts on the
Übersicht.

## Example

Given an account with an address and a Notfallkarte, made on device A with a name in its first start
When the student signs in on device B with the address and the password
Then device B says that the notebook is locked
When the student types the card's code under "Entsperren"
Then device B greets the student by that name on the Übersicht

## Evidence contract

| Outcome                          | Executable evidence                                            |
| -------------------------------- | -------------------------------------------------------------- |
| The password alone opens nothing | Device B shows "Dein Notizbuch ist gesperrt." after signing in |
| The card opens it                | "Mit Notfallkarte" and the code end the notice                 |
| The app starts on the Übersicht  | "Moin, Nele!" shows on device B without a press on a tab       |

## State

Initial state: Device A holds an account with an address and an open notebook, device B is signed out
Final state: Both devices hold the account with an open notebook
Side effects: None beyond the account's own sessions

## Sources

- QA on the way in (25.12.2026): after unlocking, a new device opened on Noten, the first tab by name
