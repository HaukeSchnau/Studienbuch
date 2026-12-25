# Open a lesson from the weekly schedule

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A lesson in Meine Woche opens its lesson sheet, as a lesson on the Übersicht does: when it is, what
changed about it, teacher and room, the course's open homework and the done homework still in reach
(for 7 days after its due date or its tick, whichever is later), and "Hausaufgabe eintragen". The course's grades live in Noten
(D83), so the sheet has no course page behind it.

## Example

Given the current week has a Mathematik lesson
When the student presses it in Meine Woche
Then the lesson sheet shows Mathematik with its day and time, teacher and room
And "Hausaufgaben in Mathematik" lists the course's open homework, with "Hausaufgabe eintragen" below

## Evidence contract

| Outcome                          | Executable evidence                                                        |
| -------------------------------- | -------------------------------------------------------------------------- |
| The lesson can be opened         | The Mathematik cell is a button                                            |
| The right lesson opens           | The sheet's heading reads "Mathematik", with "Lehrkraft" and "Raum"        |
| The course's homework is at hand | "Hausaufgaben in Mathematik" shows, and "Hausaufgabe eintragen" is enabled |
| Closing returns to the week      | "Schließen" leads back to Meine Woche on the same week                     |

## State

Initial state: A demo student (Lena) signed in on Meine Woche's current week, the notebook unlocked
Final state: Meine Woche is open again; data is unchanged
Side effects: Navigation state only

## Sources

- `apps/app/src/features/timetable/WeekScreen.tsx`
- `apps/app/src/features/timetable/LessonSheetScreen.tsx`
- `packages/domain-ui/src/timetable/LessonSheet.tsx`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/schedule/schedule_entry.dart:72`, which
  opened the course's page
