# Collect a valid student profile

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The first start's name step moves on only with a name that isn't blank and, where the term offers
more than one Jahrgang, a chosen Jahrgang. "Bist du volljährig?" is asked as a question with a
visible answer and starts on "Nein", which is a valid answer, so it never blocks the step (D87).
Where the Jahrgang has nothing to choose, the button says "Fertig" and ends the first start
([use the only available class](use-the-only-available-class.md)).

## Example

Given a new account on the first start's name step, with the term's Jahrgänge loaded
When the student types a name, picks a Jahrgang, answers "Ja" and presses "Weiter"
Then the course step opens
And the answers wait as the first start's draft until "Fertig"

## Evidence contract

| Outcome                           | Executable evidence                                                |
| --------------------------------- | ------------------------------------------------------------------ |
| An incomplete step can't move on  | "Weiter" is disabled with a blank name, or with no Jahrgang chosen |
| The adult answer is never missing | "Bist du volljährig?" shows "Nein" selected before any tap         |
| A complete step moves on          | "Weiter" leads to "Deine Fächer"                                   |

## State

Initial state: A new account on the first start's name step, in a term with several Jahrgänge, each with courses to choose, and no earlier choice: the name is empty, no Jahrgang is chosen, and "Bist du volljährig?" shows "Nein"
Final state: The course step with the name, Jahrgang and adult answer in the draft
Side effects: None; nothing reaches the notebook before "Fertig"

## Sources

- `apps/app/src/features/onboarding/OnboardingScreen.tsx` (`WhoStep`)
- Decision D87: "volljährig" stays optional, asked as a question
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/profile_setup_page.dart:20`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/profile_setup_page.dart:26`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/profile_setup_page.dart:43`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/profile_setup_page.dart:64`
