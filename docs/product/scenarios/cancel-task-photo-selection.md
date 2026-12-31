# Cancel task photo selection without changing the task

Status: accepted
Platforms: Web; iOS and Android once their own camera and gallery come
Confidence: established

## Rule

Closing the system's photo choice without a photo returns to the homework being entered, which keeps
everything typed and gains nothing.

## Example

Given the form for a new homework holds a typed line and no photo
When the student opens the photo choice and closes it without choosing
Then the form still holds the typed line
And no print is shown

## Evidence contract

| Outcome                        | Executable evidence                                               |
| ------------------------------ | ----------------------------------------------------------------- |
| Entering the homework goes on  | The form is still open, and "Foto auswählen" can be pressed again |
| Entered task data is preserved | "Was ist zu tun?" keeps the typed line                            |
| Cancellation adds nothing      | The form shows no print and no error                              |

## State

Initial state: The form for a new homework has a typed line and no photo
Final state: The form is unchanged
Side effects: None

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/infrastructure/util/image_picker_util.dart:13`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/infrastructure/util/image_picker_util.dart:34`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/tasks/add_task_form.dart:135`
