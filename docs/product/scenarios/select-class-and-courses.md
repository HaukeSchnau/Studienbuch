# Select a class and optional courses

Status: accepted
Platforms: Android, iOS
Confidence: established

## Rule

The student chooses their class when several are available and may choose the optional courses that
belong to that class before completing setup. Each subject shows once. A subject with one course is
taken and left with one tap. One with several shows how many, and a tap opens them with their
teachers: a tap on one takes it, "Nicht belegt" leaves the subject, and "Ich bin in zwei Kursen" lets
the student tick two. Courses are of one subject when its short name differs only in its number and
case, as MA1, ma2 and MA23. A Prüfungsfach can move to another course of its subject but not be left.

Subjects that exclude each other, such as Kunst and Musik, show as one choice ("Kunst oder Musik").
When the school requires that choice, setup completes only once one of them is chosen. Where the plan
has no course that comes unasked, setup waits until at least one subject is taken.

## Example

Given profile setup is complete and the selected year has two classes with distinct optional courses
When the student selects one class and one of its optional courses
Then only optional courses belonging to that class are offered
And setup can be completed with the selected class and course

## Evidence contract

| Outcome                                    | Executable evidence                                                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Class selection is required when ambiguous | `setup-continue-button` is disabled before a class is selected                                                 |
| Courses are scoped to the class            | `optional-course-list` contains the seeded course for the selected class and excludes the other class's course |
| The selection is accepted                  | `setup-continue-button` is enabled and `selected-optional-course` identifies the chosen course                 |
| A subject shows once                       | A subject with two courses shows "2 Kurse"; opened, it offers both, and one replaces the other                 |
| A required choice holds setup back         | `setup-continue-button` is disabled until one course of the required group is selected                         |

## State

Initial state: Setup has a valid profile, networking is online, and the year fixture contains two classes
Final state: One class and one optional course are selected in the in-progress setup
Side effects: No completed user profile has been persisted yet

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:64`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:82`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:96`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/classes_courses_setup_page.dart:112`
