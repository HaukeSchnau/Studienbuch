# Review app information

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The student can identify the installed Studienbuch application, its version, its owner and the
bundled open-source licenses from Profile, and reach the Impressum, the Datenschutzerklärung and
the operator's address from there.

## Example

Given a configured student has opened Profile
When the student opens About
Then the Studienbuch application name, installed version, and owner are shown
And the bundled open-source licenses, the Impressum and the Datenschutzerklärung are one tap away

## Evidence contract

| Outcome                                                          | Executable evidence                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `ABOUT_DESTINATION_REACHED` — the About screen is identified     | `about-screen` is visible after selecting `Über die App`                    |
| `APP_IDENTITY_VISIBLE` — the installed application is named      | The text `Studienbuch` and the installed version label are visible          |
| `LEGAL_NOTICE_VISIBLE` — ownership is presented                  | The Urbs UG (haftungsbeschränkt) copyright notice is visible                |
| `SOFTWARE_LICENSES_AVAILABLE` — bundled licenses can be reviewed | `software-licenses-list` is visible or directly reachable on `about-screen` |

## State

Initial state: A configured student has Profile open in a deterministic installed build
Final state: About is open and application data is unchanged
Side effects: Navigation state only

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/profile/top_panel.dart:30`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/about/about_page.dart:19`
- `app:apps/app/src/features/profile/AboutScreen.tsx`
