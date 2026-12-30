# Celebrate a day off and a late start

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

When every lesson of today is off, the Übersicht says "Alles fällt aus!" until the last of them would have
ended, with the next school day's start under it. When the first lessons are off, it says "Ausschlafen!",
when the day starts and which subjects are off, until the first lesson that takes place begins. If the day
starts with a Klausur, it names that instead of the subjects. Whoever believes it stays at home, so it
says neither unless nothing can still need the student: the device holds the whole day, the Stand is
fresh, no other lesson lies at that time, the school wrote nothing of its own beside the lesson, and no
exam is written then. Otherwise the day keeps its name or its usual greeting. An exam without a lesson
counts as a lesson: the day has a place for it and lasts until it ends.

The school's own words are a stock phrase such as "Aufgaben", or any text the import may not store: it can
name a student, so the lesson only carries a mark that there is one. The lesson's sheet then says "Deine
Schule hat etwas dazugeschrieben. Du findest es in WebUntis." The wave says nothing about it. A text of
only spaces, a dash or the short names of the lesson's own teachers doesn't count. Once the school removes
its text, the next import takes the mark away, and an open device follows with its next pull.

The rule ends at a changed lesson's substitution text and its note for everyone. WebUntis has more places
for words beside a lesson, such as `lessonInfo`, `texts`, `INFO` positions, and the course's standing
`lessonText`, which isn't counted. None of them marks a lesson, since a text that stands beside every
lesson would end all good news. The import counts how often a school uses them (`import status`), to
decide which should. What a school writes elsewhere, in its news or in IServ alone, the app can't know. In
these cases it celebrates. A lesson that takes place as planned carries no mark either, and its sheet says
nothing.

The lessons hop off the wave and the sun rises, or a cup lands, once per day and device. With reduced
motion the picture just stands there.

## Example

Given Thursday's lessons are all off, and Friday starts at 8:00 with a Klausur in Mathematik
When the student opens the Übersicht on Thursday at 7:20
Then it reads "Alles fällt aus!" and "Morgen um 8:00 Mathematik, Klausur"
And the names of Thursday's lessons stand struck through under the sun

## Evidence contract

| Outcome                                | Executable evidence                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| A day off is named                     | "Alles fällt aus!" shows, and each lesson's button says "Biologie fällt aus, 8:00 bis 9:30" |
| A late start is named                  | "Ausschlafen!" shows with "Los geht’s um 9:50" and "Deutsch fällt aus"                      |
| An old Stand says neither              | With the last read over an hour old, the day has its name and the Stand's line              |
| "Aufgaben" says neither                | The lesson reads "Entfall" and "Aufgaben", and the usual greeting shows                     |
| A text the import drops says neither   | The lesson's sheet has the sentence above under "Entfall", and the usual greeting shows     |
| A new Stand takes it back              | Once a lesson takes place again, the usual greeting shows without a reload                  |
| It moves once                          | After a reload on the same day the sun stands on the wave at once                           |
| A Klausur in the afternoon has a place | "15:00" shows with "Klausur" on the wave, and the next day's flag waits until it has ended  |

## State

Initial state: A demo student with the week above, a read under an hour old, on a school day before 8:00
Final state: The device remembers the day it celebrated; timetable data is unchanged
Side effects: None

## Sources

- `packages/core/src/timetable/Timetable.ts` (`goodNews`)
- `apps/server/src/import/NaiveImport.ts` (`hasOtherText`)
- `packages/domain-ui/src/timetable/DayLine.ts`
- `packages/domain-ui/src/timetable/useCelebration.tsx`
