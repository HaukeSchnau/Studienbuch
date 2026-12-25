# Use the only available class

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When a Jahrgang has only one class, setup selects it automatically and shows no "Klasse" choice, in
the first start and in "Profil & Kurse bearbeiten". The step then asks for the courses
alone, as at a Jahrgang without classes: "Deine Fächer" says "Der Rest steht schon im Plan.", after
"Tipp an, was du hast." where there is something to choose, and the edit is headed "Kurse". Its
required courses come with it.

## Example

Given profile setup is complete and the selected year has one class with no optional courses
When class and course setup finishes loading
Then no class selector is shown
And the student can complete setup with the class's required courses

## Evidence contract

| Outcome                                 | Executable evidence                                                    |
| --------------------------------------- | ---------------------------------------------------------------------- |
| The sole class needs no manual choice   | No "Klasse" choice shows, and the saved choice names the seeded class  |
| Optional courses are genuinely optional | `optional-course-list` is empty and `setup-continue-button` is enabled |
| Required courses are retained           | After completion, Noten's "Kurse" lists the seeded required course     |

## State

Initial state: Setup has a valid profile and the selected year contains exactly one class with required courses only
Final state: Setup is complete with the sole class and its required courses persisted
Side effects: Uses a new account per run, which spends one use of an access code

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:82`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:89`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:112`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/setup_store.dart:137`
