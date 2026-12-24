# Celebrate a school holiday on Overview

Status: accepted
Platforms: Android, iOS
Confidence: established

## Rule

When today falls within holidays, the hero counts down the days to the first lesson and names the
holidays once, with their last day. The wave runs from today to that lesson, and dragging along it goes
through the days. Snow, firs and a sled are for the winter holidays; in others the sun takes the way. A
single day off has one line that says when school resumes, and no countdown. Closures that adjoin each
other, over a weekend too, are one holiday by the name of the longest. At large text sizes a
plain notice says the same.

## Example

Given it is 24 December, within seeded winter holidays up to 9 January, and school resumes on 11 January
When the student opens Overview
Then the hero says "Heiligabend", "Noch 18 Tage frei" and "Weihnachtsferien bis 9. Januar"
And the wave shows "Heute", "Silvester" and "Schule", and no lesson of an ordinary day
And dragging to its end says "Wieder Schule" with the first lesson's time, subject and room

## Evidence contract

| Outcome                                                                          | Executable evidence                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOLIDAY_NAMED_ONCE` — the holiday is recognized                                 | `Weihnachtsferien` is visible once on the screen, in the hero, with its last day                                                                                                                                                                                      |
| `DAILY_AGENDA_REPLACED` — ordinary lessons do not compete with the holiday state | The hero counts the days left, and the wave ends at the day school resumes                                                                                                                                                                                            |
| `SNOW_ENDS`: the snow ends by itself, and an empty sky costs nothing             | About 20 seconds after the hero comes to the front or the wave is touched, no new flakes come. The last ones fall to the end, and then nothing is painted. Behind another screen it stands still. With reduced motion there is none, and only winter holidays have it |

## State

Initial state: A configured student has a frozen date inside deterministic winter-holiday fixture data
Final state: Holiday and timetable data are unchanged
Side effects: None

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/home_page.dart:46`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/holidays/holidays.dart:42`
