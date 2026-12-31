# Attach a photo to a task

Status: accepted
Platforms: Web; iOS and Android show photos added on the web until their own camera and gallery come
Confidence: established

## Rule

A student can put up to four photos on a homework, while entering it and later on its page. A photo is
there at once, offline too, and reaches the student's other devices and nobody else. It carries nothing
of where, when and with what it was taken. A photo can stand alone: the homework's line then reads
"Siehe Foto". An account that may no longer add photos still sees and removes those it has.

## Example

Given a student who is offline, on an account that may add photos
When they choose a photo that holds a position and enter the homework without typing
Then the photo is on the homework after an offline restart
And once the device is online, the student's other device shows the same photo, upright and without its position

## Evidence contract

| Outcome                                 | Executable evidence                                                                            |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Only tasks belong on a photo            | Before a photo can be chosen, the form says "Fotografiere nur deine Aufgaben, keine Personen." |
| The chosen photo is shown before saving | The form shows it as a print with a way to remove it, and "Siehe Foto" in the empty line       |
| The photo is durable                    | After an offline restart the homework's page shows its print, which opens on the whole screen  |
| The photo reaches the other device      | A second device of the student shows the print once the first is online                        |
| The photo says nothing of its place     | The bytes the second device draws hold no Exif, XMP or comment, and the picture is upright     |
| A removed photo is gone everywhere      | "Foto entfernen" on one device takes the print off the other                                   |

## State

Initial state: A configured student with two devices, no homework, and an account the server lets add photos
Final state: One homework without a photo
Side effects: The encrypted photo stays in the bucket until the daily run after its 32 days

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/infrastructure/util/image_picker_util.dart:6`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/tasks/add_task_form.dart:93`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/tasks/add_task_form.dart:135`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/tasks/add_task_form.dart:181`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/tasks/task_page.dart:207`
