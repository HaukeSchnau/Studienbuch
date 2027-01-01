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
Sichere deine Einträge jetzt. Beim nächsten Abgleich fragt die App noch einmal; erst mit „Weiter“
werden sie von diesem Gerät gelöscht." On a device that can't save them (below), it says "Beim
nächsten Abgleich werden deine Einträge von diesem Gerät gelöscht. Sichere sie vorher auf einem
Gerät, auf dem dein Notizbuch geöffnet ist.", without the link. Where another notice above the tabs
leaves the banner no room, a yellow note on the Übersicht says the same. A student
who confirms their address after the record gets an account at no school, which the deletion removes,
and the operator's `access admit` refuses the school. Until the deletion day, the school's students
keep using the app as before, and each can save their entries as a PDF in Profil under "Einträge
sichern". A cancelled exit makes the codes work again. A student who confirmed their address during
the exit, on the device that redeemed the code, is admitted with a use of it, if the code still has
one and no other school admitted them meanwhile. On the deletion day, an account that belongs to no
other school is deleted as "Konto löschen" deletes it, and each of its devices that is still signed
in learns it when it next connects within 13 months.

Each keeps its copy for one last step: "Studienbuch ist an deiner
Schule beendet. Dein Konto wurde gelöscht. Sichere jetzt deine Einträge. Mit „Weiter“ werden sie von
diesem Gerät gelöscht." The step stands in place of the whole app and comes back
after a restart, a crash or in flight mode. "Einträge sichern" makes the PDF without the server.
"Weiter" asks "Einträge löschen?" first, unless a save on this step worked or the notebook holds
nothing. A PDF from Profil doesn't count, as it may lack what was entered since. Where the phone's print
view doesn't open, as without the memory for many photos, the step says that nothing was saved and
offers "Ohne Fotos sichern". After a restart in the middle, or while the print view hasn't answered,
it says instead that the device doesn't know whether the entries were saved.
Nothing syncs, writes or signs in there, and only "Weiter" wipes the copy. The app lock stands before
the step, without its "Abmelden", which would delete the last copy for someone who can't unlock. A
device learns from the server that the school's end was the reason, also one that was off since before
the record; where the server didn't note it, the deletion day the device holds decides. One that
can't ask or read at the moment asks again before it wipes. "Moin!" then says
that Studienbuch ended at the school and the account was deleted.

These devices wipe their copy at once, without the step:

- a public computer, which may not save a file and holds its copy only in the tab's memory
- a device on which the notebook was never opened, which holds no entry it can read
- the device on which the student pressed "Konto löschen", and a device removed from the account

An account kept at another school loses only this school's notebook, courses and access, without the
step.

## Example

Given a student signed up to a school with its Zugangscode, signed in on device A, online
When the operator records the school's exit
Then device A still shows the student's overview and Profil, with "Einträge sichern"
And device A's overview shows "Studienbuch endet an deiner Schule am" with the deletion day
And the school's code on a new device's "Moin!" shows "Dieser Zugangscode passt nicht. Er ist
unbekannt, abgelaufen oder schon eingelöst."
When the operator cancels the exit
Then the same code leads to "Konto anlegen"
And device A's overview shows no banner
When the operator records the exit again, and device A shows that the day has come and goes offline
And the operator deletes the school, and device A comes back online
Then device A shows "Studienbuch ist an deiner Schule beendet." with "Einträge sichern" and "Weiter"
And after a restart without network it shows the same
And device B, offline since before the record, shows it too when it comes back
When the student presses "Einträge sichern"
Then the device saves a PDF of the entries
When the student presses "Weiter"
Then device A shows "Moin!" with "Studienbuch ist an deiner Schule beendet, und dein Konto wurde
gelöscht."

## Evidence contract

| Outcome                                          | Executable evidence                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A recorded exit ends the school's codes          | `AccessCodes.test.ts`: "a recorded exit ends the school's codes as a revocation does, and a cancel brings them back and admits the confirmation it held back"; `school-exit.e2e.ts`                                                                                                                                                                                                                                            |
| The refusal names no exit                        | `school-exit.e2e.ts`: the code shows the sentence of any unusable code                                                                                                                                                                                                                                                                                                                                                         |
| Devices receive the deletion day until a cancel  | `SchoolExit.test.ts`: "records an exit, moves it, and cancels it, and a member's phone holds the day until the cancel"                                                                                                                                                                                                                                                                                                         |
| A cancel admits confirmations the exit held back | `SchoolExit.test.ts`: "a cancel admits a sign-up confirmed after the record with its reservation and a use of its code, and leaves one confirmed without it, …"                                                                                                                                                                                                                                                                |
| The deletion deletes one-school accounts         | `SchoolExit.test.ts`: "deletes the school on its day: a one-school account goes, a kept one leaves it, and nothing names it but its record"                                                                                                                                                                                                                                                                                    |
| A sign-up under way goes with the school         | `SchoolExit.test.ts`: "a sign-up under way when the exit was recorded goes with the school, confirmed after it or not, and the letter counts it"                                                                                                                                                                                                                                                                               |
| A device of a deleted account wipes its copy     | `Deletion.test.ts` (app): "a device whose session ends because its account was deleted or it was removed forgets it; any other end keeps it"; `school-exit.e2e.ts`                                                                                                                                                                                                                                                             |
| The window keeps the app working, with the PDF   | `school-exit.e2e.ts`: the overview and "Einträge sichern" in Profil after the record, without waiting for the day to reach the device, and not the PDF itself                                                                                                                                                                                                                                                                  |
| Devices show the day until a cancel              | `NotebookSchool.browser.test.ts`: "the device holds the shown school's end from its record until its cancel", and its rows for the day the wording changes                                                                                                                                                                                                                                                                     |
| The wiped device says the school ended           | `AccountState.browser.test.tsx`: "the start says why the account went", one row per ending                                                                                                                                                                                                                                                                                                                                     |
| A device that never learned the day gets it too  | `Deletion.test.ts` (server): "only a session a school's exit ended learns that the school was the reason"; `SchoolExit.test.ts`: "deletes the school on its day: …"; `DeletionServer.test.ts` (app): "the device hears why its session ended, and never a guess"; `school-exit.e2e.ts`                                                                                                                                         |
| Only the school's end gets the last step         | `SchoolEndedScreen.browser.test.tsx`: "the entries wait for the last step only at the school's end", one row per case                                                                                                                                                                                                                                                                                                          |
| Only "Weiter" leads past the step                | `SchoolEndedScreen.browser.test.tsx`: "the step comes back after a restart with everything, and its wipe leaves nothing", "a keychain that refuses for a while neither wipes the entries nor opens the app"; `Deletion.test.ts` (app): "an account held at its school's end is never asked about, nor left"; `Account.test.ts`: "refuses another account while the device holds one whose session ended"; `school-exit.e2e.ts` |
| The step saves the entries without a session     | `SchoolEndedScreen.browser.test.tsx`: "the step stands in for the app, saves the entries without a session, then wipes"; `school-exit.e2e.ts`                                                                                                                                                                                                                                                                                  |
| A failed save never passes for a saved one       | `SchoolEndedScreen.browser.test.tsx`: "a save that failed says so, goes without the photos, and has \"Weiter\" ask first", "a save the app never finished counts as failed once it runs again"                                                                                                                                                                                                                                 |
| The app lock stands before the step              | `SchoolEndedScreen.browser.test.tsx`: "the app lock stands before the step, and opens on it"                                                                                                                                                                                                                                                                                                                                   |

`school-exit.e2e.ts` records, cancels and deletes through the `Dev` RPCs, which call the console's
code, on a school of its own that `Dev.createSchool` made.

Checked by hand on a dev instance on 12.12.2026 at 390 px, on the web with two browser contexts as
two devices of one student: after `school exit record` both showed the banner with the day, after
`cancel` neither did, after a record whose day had come both showed the ended wording, a device
offline through `school exit delete --confirm` kept it until it reconnected, and each device then
showed the sentence on "Moin!". The banner showed on an Android emulator and an iOS simulator
with the change's bundle against the same instance.

The last step was checked by hand on 24.12.2026 with the console's `record` and `delete --confirm`,
on two web devices, an Android emulator and an iOS simulator of one student, all away during the
deletion. Each showed the step when it came back, and again after a cold start in flight mode or with
the server stopped. Each saved a PDF with the homework, and the web sent no request meanwhile. On
Android the app lock asked first, at the start and after the print sheet had kept the app away for
more than a minute. After "Weiter" no database, secret, draft or PDF was left in the app's storage.
What stays is the pin of the account's key record, as after every wipe (`Ports.KeyPin`), and the file
the student saved.

## State

Initial state: One student signed up to a fresh school, signed in on one device, online
Final state: The school and the student's account deleted; the device on "Moin!"
Side effects: The school's `school_exit` row stays as the record of the deletion

## Sources

- `docs/operations/school-exit.md`
- `apps/server/src/school/SchoolExit.ts`, `apps/server/src/school/AccessCodes.ts`
- `apps/app/src/features/export/EntriesRow.tsx` ("Einträge sichern")
- `apps/app/src/features/account/SchoolEndedScreen.tsx` (the last step)
