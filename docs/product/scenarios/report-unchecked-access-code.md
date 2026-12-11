# Report an access code the server couldn't check

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When the server can't be reached, or its answer can't be read or is neither a yes, a refusal nor
the rate limit, a whole Zugangscode keeps the student on "Willkommen!". One sentence says the code
needs a connection once, the code stays in the field, and "Weiter" tries again.

## Example

Given "Willkommen!" with a whole code and no network
When the student presses "Weiter"
Then "Keine Verbindung zum Server. Für den Zugangscode brauchst du einmal Internet." shows
And the code stays in the field with "Weiter" enabled

## Evidence contract

| Outcome                     | Executable evidence                                                             |
| --------------------------- | ------------------------------------------------------------------------------- |
| The failure is explained    | "Keine Verbindung zum Server. Für den Zugangscode brauchst du einmal Internet." |
| The sign-up doesn't move on | "Willkommen!" stays, and "Konto anlegen" doesn't show                           |
| A retry needs no retyping   | The field labelled "Zugangscode" keeps the code, and "Weiter" is enabled again  |

## State

Initial state: Signed out on "Willkommen!" with a whole code typed, the device offline
Final state: Unchanged, with the code in the field
Side effects: None; no use of the code is held

## Sources

- `apps/app/src/features/account/AccessCode.ts` (`sentence.offline`, `reasonOf`)
- `apps/app/src/features/account/WelcomeScreen.tsx`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/license_form.dart:83`, the
  licence check's failure this replaces (D75)
