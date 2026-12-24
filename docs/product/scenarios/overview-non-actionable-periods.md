# Distinguish non-actionable agenda periods

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The Übersicht's day shows an empty lesson slot between two lessons as a free period, a cup labelled
"Frei", which opens nothing. A slot is a time at which the week's published lessons start, so a break
such as lunch, which starts no lesson, shows none. A finished lesson is quieter than the ones ahead, but
it still opens its lesson sheet, because the sheet holds the course's homework, which the student may
want after the lesson. In the list at large text sizes the free period reads "Freistunde", and a finished
lesson carries a tick in place of the arrow.

## Example

Given today's agenda with a finished lesson, a free period and an upcoming lesson
When the student looks at the agenda
Then the empty slot reads "Frei" and offers no action
And the finished lesson shows quieter, and opens its sheet like the upcoming one

## Evidence contract

| Outcome                               | Executable evidence                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The gap is a free period              | "Frei" shows between the two lessons and is no button; a screen reader says "Freistunde" with its times |
| The finished lesson reads as finished | Its label is grey, and its accessible label includes "vorbei"                                           |
| The finished lesson still opens       | Pressing it opens the lesson sheet with "Hausaufgaben in <subject>"                                     |
| The upcoming lesson opens             | Pressing it opens its lesson sheet                                                                      |

## State

Initial state: A demo student with today's three periods above, no closure and no change, at a fixed weekday time
Final state: The lesson sheet of the finished lesson is open; data is unchanged
Side effects: Navigation state only

## Sources

- `packages/domain-ui/src/timetable/DayWave.tsx`
- `packages/domain-ui/src/timetable/AgendaCard.tsx`
- `packages/domain-ui/src/timetable/Spoken.ts`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda.dart:49`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/agenda/agenda_entry_view.dart:88`, where
  a finished lesson opened nothing
