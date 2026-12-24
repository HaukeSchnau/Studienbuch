# Confirm a minor's absence in order

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A minor's absence needs the parent's signature, then the teacher's, both drawn on the student's
device, and it is excused only while both are there. A teacher's signature counts only under the
parent's signature it was drawn under. Either one can be removed again. Nothing in the app says that
a signature proves who drew it.

## Example

Given a minor has one unconfirmed absence
When a parent signs it and the teacher then signs it
Then the available confirmation action advances from parent to teacher
And the absence shows as excused only after the teacher signature
When the parent's signature is removed or replaced
Then the absence is no longer excused, and the teacher has to sign again

## Evidence contract

| Outcome                                   | Executable evidence                                                                                            |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Parent confirmation comes first           | The list shows `Eltern` and `Lehrkraft` as missing, and the signatures page asks for `Unterschrift der Eltern` |
| Parent confirmation alone is insufficient | After the parent signature the list shows only `Lehrkraft` as missing                                          |
| Teacher confirmation is next              | The signatures page shows the parent's signature and asks for `Unterschrift der Lehrkraft`                     |
| Both signatures complete the journey      | The list shows `Entschuldigt` after a relaunch, and both signatures can be seen                                |
| A changed parent signature reopens it     | Once the parent's signature is removed, the teacher's counts no more, also when two devices did both at once   |

## State

Initial state: A configured minor has one absence without a signature
Final state: The absence has both signatures and is excused on every device of the account
Side effects: Remove both signatures before another run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:51`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:66`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absence_view.dart:125`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/confirmation_status_view.dart:49`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/grades/confirm_with_signature.dart:132`
