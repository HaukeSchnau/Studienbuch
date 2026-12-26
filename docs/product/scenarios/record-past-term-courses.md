# Enter the courses of a Halbjahr before Studienbuch

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A student who starts using Studienbuch after a Halbjahr ended can still enter what they took then.
Noten's "Halbjahr" switch lists every ended Halbjahr without courses in which the student's Jahrgang
of that time had courses, as an outlined part. Picked, it says "Noch keine Kurse in diesem
Halbjahr" and offers "Kurse eintragen", which asks for the Jahrgang, the Klasse and the electives
of that Halbjahr. Answers left unsaved wait for the next visit, each Halbjahr's own, until
"Verwerfen" drops them. Once saved, the Halbjahr shows its courses and takes grades like any other.
"Kurse ändern" changes them, and "Halbjahr entfernen" takes them back without deleting a grade: the
grades stay under their courses until the student deletes them, and a Halbjahr with nothing left in
it is missing again. A Halbjahr whose Kurswahl the notebook holds offers neither.

## Example

Given a new student in Jahrgang 11 at a school whose last school year offered courses to Jahrgang 10
When the student opens Noten, picks the 1. Halbjahr of last school year and enters its courses
Then the Halbjahr shows those courses and takes a grade
And after "Halbjahr entfernen" the grade still shows, and once it is deleted the Halbjahr is
missing again

## Evidence contract

| Outcome                                     | Executable evidence                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Ended Halbjahre without courses are offered | Last school year's two Halbjahre show in the "Halbjahr" switch beside this one's           |
| A missing Halbjahr says what to do          | Picked, it shows "Noch keine Kurse in diesem Halbjahr" and "Kurse eintragen"               |
| The steps start from the Jahrgang of then   | "Kurse eintragen" opens with Jahrgang 10 chosen; "Speichern" returns to Noten on that term |
| A recorded Halbjahr shows its courses       | Its courses show as stickers to enter a grade on, with "Kurse ändern"                      |
| It takes grades                             | A Klausur entered in one of its courses shows on the course's page                         |
| Its courses can change                      | "Kurse ändern" with Musik instead of Kunst shows Musik and no longer Kunst                 |
| Removing keeps the grades                   | After "Halbjahr entfernen", the course with the grade still shows                          |
| An emptied Halbjahr is missing again        | Once its last grade is deleted, the Halbjahr shows "Noch keine Kurse in diesem Halbjahr"   |

## State

Initial state: A fresh account in the demo school, Jahrgang 11, online, after the first start
Final state: The notebook's history holds the 1. Halbjahr of last school year with no courses; no
grades
Side effects: None outside the account's notebook

## Sources

- `apps/app/src/features/grades/GradesScreen.tsx`
- `apps/app/src/features/grades/Gradebook.ts` (`terms`, `missing`)
- `apps/app/src/features/grades/PastTermScreen.tsx`
- `packages/core/src/notebook/CourseHistory.ts` (`record`, `remove`)
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/profile/subjects_grid.dart:35`,
  legacy's empty Halbjahr with "Jetzt Kurse wählen", which only the current Halbjahr offered
- Design `past-terms.md` (M4.9), questions 2 and 3 decided on 11.12.2026
