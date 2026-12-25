# Require a missed lesson, but no reason

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

An absence needs at least one missed lesson. A reason is voluntary, as any word for one can say
something about the student's health. The legacy apps demanded one.

## Example

Given absence registration shows two lessons for a fixed date
When the student puts the first lesson away
Then the second one stays missed, whatever the student taps
And the absence can be saved with an empty reason

## Evidence contract

| Outcome                     | Executable evidence                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| No reason is asked for      | `Eintragen` is enabled with an empty `Grund (freiwillig)`, and nothing there is preselected |
| A suggestion can be undone  | A second tap on `Krank` or `Arzttermin` empties the field                                   |
| No reason is claimed        | The absence saved without one shows its lessons and no reason, also in the PDF              |
| A missed lesson is required | The last sticker of a day stays, and a day without lessons leaves `Eintragen` disabled      |

## State

Initial state: A configured minor has two lessons on a fixed weekday and absence registration is open
Final state: One absence holds one lesson and no reason
Side effects: Remove the created absence when restoring the fixture

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/register_absence_form.dart:18`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/register_absence_form.dart:22`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/register_absence_form.dart:36`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/register_absence_form.dart:65`
