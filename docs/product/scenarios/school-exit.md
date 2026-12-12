# A school leaves Studienbuch

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Once the operator records a school's exit, the school's Zugangscodes are refused as a revoked code
is, also in a sign-up already under way. The refusal doesn't mention the exit. A student who
confirms their address after the record gets an account at no school, which the deletion removes,
and the operator's `access admit` refuses the school. Until the deletion day, the school's students
keep using the app as before, and each can save their entries as a PDF in Profil under "Einträge
sichern". A cancelled exit makes the codes work again. A student who confirmed their address during
the exit, on the device that redeemed the code, is admitted with a use of it, if the code still has
one and no other school admitted them meanwhile. On the deletion day, an account that belongs to no
other school is deleted as "Konto löschen" deletes it, and each of its devices that is still signed
in wipes its copy when it next connects and shows "Willkommen!". An account kept at another school
loses only this school's notebook, courses and access.

## Example

Given a student signed up to a school with its Zugangscode, signed in on device A, online
When the operator records the school's exit
Then device A still shows the student's overview and Profil, with "Einträge sichern"
And the school's code on a new device's "Willkommen!" shows "Dieser Zugangscode passt nicht. Er ist
unbekannt, abgelaufen oder schon eingelöst."
When the operator cancels the exit
Then the same code leads to "Konto anlegen"
When the operator records the exit again and deletes the school on its deletion day
Then device A wipes the account and shows "Willkommen!"

## Evidence contract

| Outcome                                          | Executable evidence                                                                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A recorded exit ends the school's codes          | `AccessCodes.test.ts`: "a recorded exit ends the school's codes as a revocation does, and a cancel brings them back and admits the confirmation it held back"; `school-exit.e2e.ts` |
| The refusal names no exit                        | `school-exit.e2e.ts`: the code shows the sentence of any unusable code                                                                                                              |
| Devices receive the deletion day until a cancel  | `SchoolExit.test.ts`: "records an exit, moves it, and cancels it, and a member's phone holds the day until the cancel"                                                              |
| A cancel admits confirmations the exit held back | `SchoolExit.test.ts`: "a cancel admits a sign-up confirmed after the record with its reservation and a use of its code, and leaves one confirmed without it, …"                     |
| The deletion deletes one-school accounts         | `SchoolExit.test.ts`: "deletes the school on its day: a one-school account goes, a kept one leaves it, and nothing names it but its record"                                         |
| A sign-up under way goes with the school         | `SchoolExit.test.ts`: "a sign-up under way when the exit was recorded goes with the school, confirmed after it or not, and the letter counts it"                                    |
| A device of a deleted account wipes its copy     | `Deletion.test.ts` (app): "a device whose session ends because its account was deleted or it was removed forgets it; any other end keeps it"; `school-exit.e2e.ts`                  |
| The window keeps the app working, with the PDF   | `school-exit.e2e.ts`: the overview and "Einträge sichern" in Profil after the record, without waiting for the day to reach the device, and not the PDF itself                       |

`school-exit.e2e.ts` records, cancels and deletes through the `Dev` RPCs, which call the console's
code, on a school of its own that `Dev.createSchool` made.

## Open

- No screen shows the deletion day. Devices hold it (`SchoolEnd`), but nothing in the app reads
  it, so a student learns the day only from the school.
- A device that wiped itself after the deletion shows "Willkommen!" without a sentence that says
  why, unlike a removed device.

## State

Initial state: One student signed up to a fresh school, signed in on one device, online
Final state: The school and the student's account deleted; the device on "Willkommen!"
Side effects: The school's `school_exit` row stays as the record of the deletion

## Sources

- `docs/operations/school-exit.md`
- `apps/server/src/school/SchoolExit.ts`, `apps/server/src/school/AccessCodes.ts`
- `apps/app/src/features/export/EntriesRow.tsx` ("Einträge sichern")
