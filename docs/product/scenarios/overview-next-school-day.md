# Advance Overview to the next relevant school day

Status: accepted
Platforms: Android, iOS
Confidence: established

## Rule

When no lessons remain today, Overview says that today is done and puts the next relevant school day on
the wave, instead of an empty, finished agenda. A flag at the marker names that day, so nobody takes it
for today.

## Example

Given today's final lesson has ended and the next school day has one course
When the student opens Overview
Then the next school day is identified
And its upcoming course is shown

## Evidence contract

| Outcome                                                                   | Executable evidence                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `NEXT_SCHOOL_DAY_IDENTIFIED` — the agenda advances beyond today           | `overview-agenda` shows the seeded next-school-day relative label, such as "Morgen", on the flag |
| `NEXT_SCHOOL_DAY_COURSE_VISIBLE` — the future agenda is populated         | The seeded next-school-day course is visible within `overview-agenda`                            |
| `FINISHED_DAY_NOT_PRESENTED` — the completed day is not the active agenda | The seeded completed course from today is absent from `overview-agenda`                          |

## State

Initial state: A configured student has no remaining lessons today, one course on the next weekday, no holiday, and a frozen post-school time
Final state: Timetable data is unchanged
Side effects: None

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda.dart:35`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda.dart:94`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda.dart:140`
