# Confirm a minor's absence in order

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A minor's absence needs the parent's signature, then that of the teacher of each course it missed, all
drawn on the student's device, and it is excused only while all are there. A teacher's signature counts only under the
parent's signature it was drawn under. Either one can be removed again. Below the Jahrgang
the school sets, the class teacher signs once in place of the courses' teachers. Nothing in the app says that
a signature proves who drew it. So under a teacher's line stands the course, before and after it is signed, and never
a name.

## Example

Given a minor has one unconfirmed absence in two courses
When a parent signs it and both teachers then sign it
Then the available confirmation action advances from parent to teacher
And the absence shows as excused only after the last teacher's signature
When the parent's signature is removed or replaced
Then the absence is no longer excused, and the teachers have to sign again

## Evidence contract

| Outcome                                   | Executable evidence                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Parent confirmation comes first           | The slip has a line for `Eltern` and one per course, and offers `Unterschreiben lassen` only for `Eltern`                    |
| Parent confirmation alone is insufficient | The slip stays among what is open after the parent's signature, and after the first teacher's                                |
| Teacher confirmation is next              | The slip shows the parent's signature and offers `Unterschreiben lassen` for each course's teacher                           |
| All signatures complete the journey       | The slip gets its stamp `entschuldigt`, then stands under `Erledigt`, also after a relaunch, and every signature can be seen |
| The class teacher signs below the limit   | An absence in a Halbjahr of Jahrgang 10 lacks the signature of the `Klassenlehrkraft`, and one of theirs excuses it          |
| A changed parent signature reopens it     | Once the parent's signature is removed, the teachers' count no more, also when two devices did both at once                  |
| A deleted absence says so                 | Whoever is signing sees `Diese Fehlzeit gibt es nicht mehr` and only the way to `Alle Fehlzeiten`                            |

## State

Initial state: A configured minor has one absence without a signature
Final state: The absence has all signatures and is excused on every device of the account
Side effects: Remove the signatures before another run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:51`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:66`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:125`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/confirmation_status_view.dart:49`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/confirm_with_signature.dart:132`
