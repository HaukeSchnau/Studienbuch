# Order available school years

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The first start offers the Jahrgänge the current term has courses or classes for, lowest first, each
as its number. A term with one Jahrgang has it chosen already, and a student who chose courses for
the term before starts on that choice's Jahrgang.

## Example

Given a current term that offers courses to Jahrgang 12, 11 and 13
When a new student reaches the first start's name step
Then the "Jahrgang" choice reads 11, 12, 13, with none chosen
And at a school whose term offers only Jahrgang 11, 11 is chosen already

## Evidence contract

| Outcome                       | Executable evidence                                                   |
| ----------------------------- | --------------------------------------------------------------------- |
| Jahrgänge run lowest first    | The pills under "Jahrgang" read `11`, `12`, `13` in this order        |
| None is guessed among several | No pill under "Jahrgang" is selected, and "Weiter" is disabled        |
| A lone Jahrgang needs no tap  | With one Jahrgang, its pill is selected and a name enables the button |

## State

Initial state: A new account on the first start's name step, with a term of three Jahrgänge
Final state: Unchanged; nothing is written before "Fertig"
Side effects: None

## Sources

- `apps/app/src/features/onboarding/Onboarding.ts` (`gradeLevels`)
- `apps/app/src/features/onboarding/OnboardingScreen.tsx`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/setup_store.dart:21`, which listed school
  years by descending current grade as "<grade> (<year name>)"
