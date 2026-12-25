# Explain a timetable substitution on Overview

Status: accepted
Platforms: Android, iOS
Confidence: established

## Rule

A timetable change remains anchored to its scheduled lesson. The wave shows what is new, the teacher or
the room, on a yellow note under the lesson, strikes through what it replaced while the marker is there,
and strikes through a cancelled lesson. The lesson's sheet and its accessible label name the kind of
change.

When the teacher is gone and the plan names nobody instead, the note says so, because the school hasn't
said yet who comes or whether the lesson takes place. The school's own phrase takes its place, such as
"EVA", but not a "Vertretung" that names nobody. "Freisetzung" cancels the lesson, whoever it names.
The app never says why a teacher is missing.

## Example

Given today's agenda contains a seeded cancelled lesson and a seeded teacher substitution
When the student opens Overview
Then each affected lesson carries its change, and its accessible label names the type
And the replaced course or teacher is visibly marked as changed

## Evidence contract

| Outcome                                                               | Executable evidence                                                                           |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `CANCELLATION_EXPLAINED` — the cancelled lesson is understandable     | The seeded lesson exposes `cancelled` state and the text `Entfall`                            |
| `SUBSTITUTION_EXPLAINED` — the teacher change is understandable       | The seeded lesson shows the new teacher on a note, and its accessible label says `Vertretung` |
| `NOBODY_NAMED` — no substitute is claimed where the plan names none   | The lesson's sheet says `Vertretung offen`, and a narrow column says `Vertr.?`                |
| `SCHEDULE_CONTEXT_PRESERVED` — each change remains tied to its lesson | Both affected rows retain their seeded scheduled times and course identities                  |

## State

Initial state: A configured student has a deterministic current-day agenda with one cancellation and one teacher substitution
Final state: Agenda and substitution data are unchanged
Side effects: None

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda_entry_view.dart:70`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda_entry_view.dart:112`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/substitutions/substitution.dart:17`
