# Delete the account by holding or after a question

Status: accepted
Platforms: Android, iOS, web
Confidence: established

## Rule

Only two things delete the account: holding „Zum Löschen halten“ until it is full, or pressing it and
answering „Konto endgültig löschen?“ with „Endgültig löschen“. A press is anything shorter, by a
finger, a key, a screen reader, a switch or the voice. Whatever interrupts the hold, such as sliding
off, another finger, an alert, the print sheet, another app or a lost connection, deletes nothing.
With a screen reader on, a phone only ever asks. The question takes no answer in its first half second, so the second tap
of a double one deletes nothing either.

## Example

Given a student who signed in just now has „Konto löschen“ open
When the student lets go halfway
Then the app asks „Konto endgültig löschen?“, and „Abbrechen“ keeps the account
When the student holds the button until it is full
Then the account is gone, the device shows the start, and the Notfallkarte signs in nowhere

## Evidence contract

| Outcome                                            | Executable evidence                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| Nothing but a whole hold acts without a question   | `HoldButton.browser.test.tsx`, `holding.test.ts`                      |
| A double tap doesn't answer the question           | `useConfirm.browser.test.tsx`, `DeleteAccountScreen.browser.test.tsx` |
| A failed deletion offers only what still helps     | `DeleteAccountScreen.browser.test.tsx`                                |
| The server deletes only after a fresh sign-in      | `apps/server/src/account/Deletion.test.ts`                            |
| The device forgets the account once the server did | `apps/app/src/features/account/Deletion.test.ts`                      |

## State

Initial state: A signed-in student with a Notfallkarte
Final state: The account no longer exists
Side effects: None on other accounts
