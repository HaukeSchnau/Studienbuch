# Skip parent confirmation for an adult

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

An adult student's absence needs only its courses' teachers' signatures to become excused. Whether the student
is an adult is their own answer in the profile.

## Example

Given an adult student has scheduled courses and no absences
When the student registers an absence and the teacher signs it
Then no parent confirmation action is requested
And the absence becomes fully excused after the teacher signature

## Evidence contract

| Outcome                                    | Executable evidence                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Adult registration skips the parent        | The new absence shows only `Lehrkraft` as missing                          |
| The teacher is the requested signer        | The signing page is titled `Unterschrift der Lehrkraft für` and the course |
| Teacher confirmation completes the absence | The absence shows `Entschuldigt` after relaunch                            |

## State

Initial state: A configured adult has one scheduled course on a fixed date and no absences
Final state: One absence exists with the teacher's signature
Side effects: Delete the absence before another run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/register_absence_form.dart:93`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:51`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/confirmation_status_view.dart:49`
