# Restart interrupted setup safely

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The first start writes nothing to the notebook before "Fertig", so an interrupted first start never
counts as done. Its answers wait on the device as a draft: a reload or a restart returns to the step
the student left, with the name and the picked courses still there, and the tabs stay closed until
"Fertig". A public computer keeps the account and its draft in memory only, so there a reload loses
them.

## Example

Given a new account on the first start's course step, with a name typed and two courses picked
When the app is closed and started again
Then the course step shows again with the same two courses picked
And no tab is reachable

## Evidence contract

| Outcome                              | Executable evidence                                                   |
| ------------------------------------ | --------------------------------------------------------------------- |
| An unfinished first start isn't done | After the restart, "Klassen und Kurse" or "Kurse" shows, not the tabs |
| The answers survive the restart      | The two picked courses are still picked; "Zurück" shows the name      |
| Nothing partial reaches the app      | "Übersicht" and "Moin, <name>!" are absent                            |

## State

Initial state: A new account at the demo school on a device that keeps its data (not a public computer), its card saved, on the course step with a draft
Final state: The same draft on the same step; the notebook holds no name and no course choice
Side effects: None

## Sources

- `apps/app/src/features/onboarding/OnboardingState.ts` (`draft`, `finish`)
- `apps/app/src/features/onboarding/OnboardingGate.tsx`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/welcome_page.dart:27`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/setup_store.dart:70`
