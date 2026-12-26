# Route a device without an account to the access code

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A device that never held an account, and has no sign-up waiting for its mailed code, starts at
"Moin!", which asks for the school's Zugangscode (D75). No tab is reachable before that. Other
signed-out states, such as a sign-up waiting for its mailed code or a sign-out earlier in the same
run, start elsewhere.

## Example

Given a device that never signed in
When the student starts the app
Then "Moin!" asks for the Zugangscode
And no tab is reachable

## Evidence contract

| Outcome                          | Executable evidence                                           |
| -------------------------------- | ------------------------------------------------------------- |
| The access code comes first      | The heading "Moin!" and the field labelled "Zugangscode" show |
| The app stays closed without one | "Übersicht", "Meine Woche", "Noten" and "Profil" are absent   |

## State

Initial state: A fresh device or browser profile with no account and no sign-up in progress
Final state: Unchanged
Side effects: None

## Sources

- `apps/app/src/features/account/WelcomeScreen.tsx`
- `apps/app/src/features/account/AccountGates.tsx`
- Hauke's decision D75: sign-up starts with the school's access code, which replaced licences
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/welcome_page.dart:23`
