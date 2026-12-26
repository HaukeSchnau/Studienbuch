# Use the only available class

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When a Jahrgang has only one class, setup selects it automatically and shows no "Klasse" choice, in
the first start and in "Profil und Kurse". The step then asks for the courses
alone, as at a Jahrgang without classes: "Deine Fächer" says "Tipp an, was du hast. Der Rest steht
schon im Plan.", and the edit is headed "Kurse". Its required courses come with it.

Where such a Jahrgang has no course to choose either, the first start leaves "Deine Fächer" out: the
name step ends it with "Fertig", also after a restart. The same holds where a new Halbjahr asks for its
courses ([the new Halbjahr goes on](new-halbjahr-keeps-the-courses.md)) and has none to choose.

## Example

Given profile setup is complete and the selected year has one class with no optional courses
When the student is on the first start's name step
Then its button says "Fertig", and no step for classes or courses follows
And setup is complete with the class's required courses

## Evidence contract

| Outcome                               | Executable evidence                                                   |
| ------------------------------------- | --------------------------------------------------------------------- |
| The sole class needs no manual choice | No "Klasse" choice shows, and the saved choice names the seeded class |
| No step without a question            | "Fertig" on the name step leads to "Fertig, <name>!"                  |
| Required courses are retained         | After completion, Noten's "Kurse" lists the seeded required course    |

## State

Initial state: Setup has a valid profile and the selected year contains exactly one class with required courses only
Final state: Setup is complete with the sole class and its required courses persisted
Side effects: Uses a new account per run, which spends one use of an access code

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:82`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:89`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:112`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/setup_store.dart:137`
