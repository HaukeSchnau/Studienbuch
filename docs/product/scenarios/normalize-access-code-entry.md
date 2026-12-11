# Normalize access-code entry

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The Zugangscode field shows what is typed or pasted as the code is printed: 16 characters of
Crockford's alphabet in four groups of four, upper case, with the hyphens set by the app. Case,
blanks and hyphens don't matter, `I` and `L` count as `1` and `O` as `0`, and any other character
outside the alphabet is dropped. "Weiter" stays off until the code is whole.

## Example

Given "Willkommen!" with an empty Zugangscode field
When the student types "abcd efgh ijkl mnop"
Then the field shows "ABCD-EFGH-1JK1-MN0P"
And "Weiter" turns on only with the sixteenth character

## Evidence contract

| Outcome                           | Executable evidence                                                |
| --------------------------------- | ------------------------------------------------------------------ |
| The code shows as printed         | The field labelled "Zugangscode" holds `ABCD-EFGH-1JK1-MN0P`       |
| A partial code can't be submitted | "Weiter" is disabled with fifteen characters                       |
| A whole code can be submitted     | "Weiter" is enabled                                                |
| A whole code is marked            | The field shows a tick whose accessible name is "Code vollständig" |

## State

Initial state: Signed out on "Willkommen!", online
Final state: Unchanged, with the formatted code in the field
Side effects: None; the code has not been sent

## Sources

- `packages/api/src/Access.ts` (`repair`, `format`, `isCode`)
- `apps/app/src/features/account/TypedCode.ts`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/license_form.dart:15`, the
  licence key's grouped entry this replaces (D75)
