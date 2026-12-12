# A school leaves Studienbuch

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Once the operator records a school's exit, the school's Zugangscodes are refused as a revoked code
is, also in a sign-up already under way. The refusal doesn't mention the exit. Until a cancel, the
Übersicht of every device of the school's students shows a banner with the deletion day, "Studienbuch
endet an deiner Schule am 31. Juli 2027. Sichere vorher deine Einträge.", whose "Einträge sichern"
opens Profil. From the deletion day on, the banner says "Studienbuch ist an deiner Schule beendet.
Sichere deine Einträge jetzt: Beim nächsten Abgleich werden sie von diesem Gerät gelöscht." A student
who confirms their address after the record gets an account at no school, which the deletion removes,
and the operator's `access admit` refuses the school. Until the deletion day, the school's students
keep using the app as before, and each can save their entries as a PDF in Profil under "Einträge
sichern". A cancelled exit makes the codes work again. A student who confirmed their address during
the exit, on the device that redeemed the code, is admitted with a use of it, if the code still has
one and no other school admitted them meanwhile. On the deletion day, an account that belongs to no
other school is deleted as "Konto löschen" deletes it, and each of its devices that is still signed
in wipes its copy when it next connects and shows "Willkommen!" with the sentence that Studienbuch
ended at the school and the account was deleted. An account kept at another school
loses only this school's notebook, courses and access.

## Example

Given a student signed up to a school with its Zugangscode, signed in on device A, online
When the operator records the school's exit
Then device A still shows the student's overview and Profil, with "Einträge sichern"
And device A's overview shows "Studienbuch endet an deiner Schule am" with the deletion day
And the school's code on a new device's "Willkommen!" shows "Dieser Zugangscode passt nicht. Er ist
unbekannt, abgelaufen oder schon eingelöst."
When the operator cancels the exit
Then the same code leads to "Konto anlegen"
And device A's overview shows no banner
When the operator records the exit again and deletes the school on its deletion day
Then device A wipes the account and shows "Willkommen!" with "Studienbuch ist an deiner Schule
beendet. Darum wurde dein Konto gelöscht"

## Evidence contract

| Outcome                                          | Executable evidence                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A recorded exit ends the school's codes          | `AccessCodes.test.ts`: "a recorded exit ends the school's codes as a revocation does, and a cancel brings them back and admits the confirmation it held back"                  |
| The refusal names no exit                        | None yet: `AccessCodes.reserve` answers `CodeUnavailable` for an exit through the revoked code's branch, but the test above checks only that it fails; checked by hand (below) |
| Devices receive the deletion day until a cancel  | `SchoolExit.test.ts`: "records an exit, moves it, and cancels it, and a member's phone holds the day until the cancel"                                                         |
| A cancel admits confirmations the exit held back | `SchoolExit.test.ts`: "a cancel admits a sign-up confirmed after the record with its reservation and a use of its code, and leaves one confirmed without it, …"                |
| The deletion deletes one-school accounts         | `SchoolExit.test.ts`: "deletes the school on its day: a one-school account goes, a kept one leaves it, and nothing names it but its record"                                    |
| A sign-up under way goes with the school         | `SchoolExit.test.ts`: "a sign-up under way when the exit was recorded goes with the school, confirmed after it or not, and the letter counts it"                               |
| A device of a deleted account wipes its copy     | `Deletion.test.ts` (app): "a device whose session ends because its account was deleted or it was removed forgets it; any other end keeps it"                                   |
| The window keeps the app working, with the PDF   | None yet: checked by hand on a dev instance on 12.12.2026 (below)                                                                                                              |
| Devices show the day until a cancel              | `NotebookSchool.browser.test.ts`: "the device holds the shown school's end from its record until its cancel", and its rows for the day the wording changes                     |
| The wiped device says the school ended           | `AccountState.browser.test.tsx`: "the start says why the account went", one row per ending                                                                                     |

No E2E test implements this contract. `apps/e2e` reaches the server only through the `Dev` RPCs,
and recording, cancelling and deleting an exit are console commands, which a preview's CI run
can't call. An E2E test needs `Dev` RPCs that record, cancel and delete the exit of a school that
`Dev.createSchool` made.

Checked by hand on a dev instance on 12.12.2026, on the web, with a school from
`Dev.createSchool` and a student signed up with a Notfallkarte: after `school exit record` the
student's overview and Profil stayed as before, a new device's "Willkommen!" refused the code with
the sentence above, after `school exit cancel` the code led to "Konto anlegen", and after a
recorded exit and `school exit delete --confirm` the student's open device went to "Willkommen!".

Checked by hand on a dev instance on 12.12.2026 at 390 px, on the web with two browser contexts as
two devices of one student: after `school exit record` both showed the banner with the day, after
`cancel` neither did, after a record whose day had come both showed the ended wording, a device
offline through `school exit delete --confirm` kept it until it reconnected, and each device then
showed the sentence on "Willkommen!". The banner showed on an Android emulator and an iOS simulator
with the change's bundle against the same instance.

## State

Initial state: One student signed up to a fresh school, signed in on one device, online
Final state: The school and the student's account deleted; the device on "Willkommen!"
Side effects: The school's `school_exit` row stays as the record of the deletion

## Sources

- `docs/operations/school-exit.md`
- `apps/server/src/school/SchoolExit.ts`, `apps/server/src/school/AccessCodes.ts`
- `apps/app/src/features/export/EntriesRow.tsx` ("Einträge sichern")
