# Open a course in its historical semester

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A course opened in Noten keeps the Halbjahr it was opened from: its page names that term and shows
the course's Stand and grades in that term only. The page carries no homework at all: homework lives
on the Übersicht and on the lesson sheets.

## Example

Given the previous Halbjahr holds Geschichte with grades
When the student picks that Halbjahr in Noten and opens Geschichte
Then the course page names Geschichte and the previous Halbjahr
And it lists that term's Geschichte grades, with no homework anywhere on the page

## Evidence contract

| Outcome                 | Executable evidence                                                       |
| ----------------------- | ------------------------------------------------------------------------- |
| The right course opens  | The heading reads "Geschichte"                                            |
| The term is kept        | The previous Halbjahr's name shows under the heading, also after a reload |
| That term's grades show | The term's Geschichte grades show, and none of another term               |
| No homework actions     | "Hausaufgabe eintragen" and any homework row are absent                   |

## State

Initial state: A student with Geschichte grades in the previous Halbjahr, on Noten
Final state: Geschichte's page for the previous Halbjahr is open; data is unchanged
Side effects: Navigation state only

## Sources

- `apps/app/src/features/grades/CourseGradesScreen.tsx`
- `apps/app/src/features/grades/GradesRoutes.ts` (`course` names the term in the link)
- Hauke's decision D83
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/courses/course_page.dart:117`, where a
  course page of an earlier semester hid its homework panel
