# Set a course's A/B-week recurrence

Status: rejected by Hauke's decision D12 (28.10.2026), which dropped timetable editing
Platforms: Android, iOS
Confidence: established

## Rejected

Students no longer edit the timetable. A and B weeks come from the import, which labels each week as
the school does. The rest of this file records legacy's behavior and is no rewrite requirement.

## Rule

While correcting the timetable, the student can choose whether a course occurs every week, only
in A weeks, or only in B weeks, and the chosen recurrence is visible on the course.

## Example

Given a timetable course currently occurs every week
When the student changes its recurrence to A week and then B week
Then the course first exposes an A badge and then a B badge
And the final B-week recurrence remains after reopening My Week

## Evidence contract

| Outcome                                                       | Executable evidence                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `EVERY_WEEK_BASELINE` — the initial recurrence is established | The seeded course exposes `every-week` recurrence and no A/B badge                          |
| `A_WEEK_SELECTED` — the first change is visible               | The seeded course exposes `a-week` recurrence and an `A` badge                              |
| `B_WEEK_SELECTED` — the second change is discriminating       | The seeded course exposes `b-week` recurrence and a `B` badge while the `A` badge is absent |
| `B_WEEK_PERSISTED` — recurrence survives navigation           | After leaving and reopening My Week, the seeded course still exposes `b-week` recurrence    |

## State

Initial state: A configured student with a completed tutorial has one every-week course in a deterministic timetable slot
Final state: The seeded course occurs only in B weeks
Side effects: The fixture must restore the course to every-week recurrence before another independent run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/schedule/schedule_entry.dart:90`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/schedule/schedule_entry.dart:154`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/schedule/schedule_entry.dart:220`
