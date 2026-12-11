# Accept only valid grade points

Status: accepted
Platforms: Android, iOS, web
Confidence: corroborated

## Rule

A student can save a new grade only when its value is on the term's scale (D84): in the Oberstufe 0
to 15 points, with a half point for a Mitarbeit or a Zwischenstand but not for a Klausur or the
Zeugnisnote at the term's end, and below it whole marks from 1 to 6. A grade keeps the scale it was
entered on: after the student corrects the Jahrgang, it is corrected on that scale.

## Example

Given the grade sheet is open for a Jahrgang 11 course with no pending edit
When the student picks Mündlich, 11 and the half point
Then the sheet shows 11,5 and the Save action becomes available
When the student switches the kind to Klausur
Then the half point is gone, the value is 11 and the Save action stays available

## Evidence contract

| Outcome                                   | Executable evidence                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| A half point is offered for the Mitarbeit | The "Ein halber Punkt mehr" checkbox is checked and Save is enabled for Mündlich, 11 |
| A Klausur keeps whole points              | The checkbox is absent and "11 Punkte" stays checked after choosing Klausur          |

## State

Initial state: A signed-in student in Jahrgang 11 has one chosen course, and its grade sheet is open
Final state: No grade has been saved
Side effects: Cancel the sheet, which drops its draft

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/grades_card/master_grade/add_master_grade_form.dart:30`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/grades_card/written_grade/add_written_grade_form.dart:28`
- `react-native:Studienbuch-Legacy/packages/app-mobile/src/features/courses/grades/master/edit-master-grade.tsx:43`
- `react-native:Studienbuch-Legacy/packages/app-mobile/src/features/courses/grades/written/add-written-grade.tsx:25`
