# Delete the account by holding or after a question

Status: accepted
Platforms: Android, iOS, web
Confidence: established

## Rule

Only two things delete the account: holding „Zum Löschen halten“ until it is full, or pressing it and
answering „Konto endgültig löschen?“ with „Endgültig löschen“. A press is anything shorter, by a
finger, a key, a screen reader, a switch or the voice. Whatever interrupts the hold, such as sliding
off, another finger, an alert, the print sheet, another app or a lost connection, deletes nothing.
With a screen reader on, a phone only ever asks. In the browser the question, like every one before a
step that destroys something, takes that answer only after half a second, so the second click of a
double one deletes nothing either.

While „Einträge vorher sichern“ makes its PDF, the button is busy and takes neither, because the PDF is
made of what it deletes. „Abmelden“ waits in the same way. A PDF that can't be made gives both back, and
no wait is longer than the photos' 20 seconds and a minute for the print sheet.

## Example

Given a student who signed in just now has „Konto löschen“ open
When the student lets go halfway
Then the app asks „Konto endgültig löschen?“, and „Abbrechen“ keeps the account
When the student holds the button until it is full
Then the account is gone, the device shows the start, and the Notfallkarte signs in nowhere

## Evidence contract

| Outcome                                            | Executable evidence                              |
| -------------------------------------------------- | ------------------------------------------------ |
| Nothing but a whole hold acts without a question   | `HoldButton.browser.test.tsx`, `holding.test.ts` |
| A double tap doesn't answer the question           | `useConfirm.browser.test.tsx`                    |
| A failed deletion offers only what still helps     | `DeleteAccountScreen.browser.test.tsx`           |
| Nothing deletes the entries under their PDF        | the same, and `SignOutButton.browser.test.tsx`   |
| The server deletes only after a fresh sign-in      | `apps/server/src/account/Deletion.test.ts`       |
| The device forgets the account once the server did | `apps/app/src/features/account/Deletion.test.ts` |

## State

Initial state: A signed-in student with a Notfallkarte
Final state: The account no longer exists
Side effects: None on other accounts
