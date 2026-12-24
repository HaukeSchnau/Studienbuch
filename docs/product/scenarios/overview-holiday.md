# Celebrate a school holiday on Overview

Status: accepted
Platforms: Android, iOS
Confidence: established

## Rule

When the relevant school day falls within a known holiday, Overview replaces the ordinary agenda
with a card that names the holiday, its last day and when school resumes. Nothing else on the screen
repeats the name.

## Example

Given the relevant school day is within seeded autumn holidays
When the student opens Overview
Then the card names the autumn holidays, and their last day while it is still ahead
And the ordinary daily agenda is not shown

## Evidence contract

| Outcome                                                                          | Executable evidence                                                                               |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `HOLIDAY_NAMED_ONCE` — the holiday is recognized                                 | `Herbstferien` is visible once on the screen, in the card, with its last day until that day comes |
| `DAILY_AGENDA_REPLACED` — ordinary lessons do not compete with the holiday state | The card shows when school resumes and no lesson row                                              |

## State

Initial state: A configured student has a frozen date inside deterministic autumn-holiday fixture data
Final state: Holiday and timetable data are unchanged
Side effects: None

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/home_page.dart:46`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/holidays/holidays.dart:42`
