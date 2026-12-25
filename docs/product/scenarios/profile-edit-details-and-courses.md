# Edit profile details and courses

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A configured student can change their name, "volljährig", Jahrgang, Klasse and this term's courses
from Profil's "Profil und Kurse", then return to Profil with the changes visible. The edit
runs the first start's two steps as two pages, starting from what the notebook holds. The way back,
also Android's, leads from the courses to the name and Jahrgang, and from there to Profil. What was
changed stays unsaved until the next visit, as in the app's sheets, and "Verwerfen" drops it.
"Fertig" writes only what changed, on the device first, so an edit made offline
shows at once and waits to be sent; a refused course choice brings the course step back with its
reason. A dropped course leaves the timetable, and its grades and homework stay under its name; added
back, its grades count again. When the term's choice lacks a required elective, as after a term
change made offline before the term's courses arrived, the row says "Noch zu wählen:" with the
missing choice.

## Example

Given a configured student is viewing Profil
When the student changes the name, "volljährig", the class and one elective and presses "Fertig"
Then Profil shows the new name and class
And Meine Woche shows the new elective's lessons instead of the old one's

## Evidence contract

| Outcome                                                                   | Executable evidence                                                                 |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `PROFILE_EDIT_REACHED` — editing starts from the accepted settings action | "Profil bearbeiten" shows the seeded name and Jahrgang                              |
| `PROFILE_DETAILS_UPDATED` — committed identity changes are visible        | `profile-screen` shows the updated initials and first-name profile heading          |
| `COURSE_SELECTION_UPDATED` — committed course changes are visible         | The new elective's lessons show in Meine Woche and the replaced elective's are gone |
| `EDIT_FLOW_CLOSED` — completion returns to Profile                        | Profil is visible and "Profil bearbeiten" is not                                    |

## State

Initial state: A configured online student has deterministic editable profile, class, and course data
Final state: The updated name, age status, class, and elective are stored
Side effects: The fixture must restore the original profile and course selection before another independent run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/profile/top_panel.dart:49`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/edit_profile_page.dart:21`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/edit_profile_page.dart:28`
