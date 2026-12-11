# Reject an unusable access code

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A whole Zugangscode the server won't take, because it is unknown, revoked, expired or used up, keeps
the student on "Willkommen!" with the code in the field and one sentence that says why. Changing the
code clears the sentence. Once too many refused tries came from one address, or for one code, within
the server's window, a try gets its own sentence, which asks the student to wait. A code the server
takes never counts toward that limit.

## Example

Given "Willkommen!" online with a whole code the demo school never issued
When the student presses "Weiter"
Then "Dieser Zugangscode passt nicht. Er ist unbekannt, abgelaufen oder schon eingelöst." shows
And the code stays in the field, where the student can correct it

## Evidence contract

| Outcome                      | Executable evidence                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| The refusal says why         | "Dieser Zugangscode passt nicht. Er ist unbekannt, abgelaufen oder schon eingelöst." |
| The sign-up doesn't move on  | "Willkommen!" stays, and "Konto anlegen" doesn't show                                |
| The code can be corrected    | The field labelled "Zugangscode" keeps the code and stays editable                   |
| An edit clears the refusal   | After one character changes, the sentence is gone                                    |
| Repeated refusals are slowed | Past the limit: "Das waren zu viele Versuche hintereinander. …"                      |

## State

Initial state: Signed out on "Willkommen!", online, with a whole code the server doesn't know
Final state: Unchanged; no account and no held use of any code
Side effects: The server counts the refusal toward its limits for the address and the code

## Sources

- `apps/app/src/features/account/AccessCode.ts` (`sentence`, `reasonOf`)
- `apps/app/src/features/account/WelcomeScreen.tsx`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/license_form.dart:70`, the
  licence key's rejection this replaces (D75)
