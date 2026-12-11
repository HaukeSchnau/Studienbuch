# Navigate between the main destinations

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A signed-in student who finished the first start moves directly between four tabs: Übersicht, Meine
Woche, Noten and Profil (D83). Exactly one of them is selected at a time.

## Example

Given a student on the Übersicht
When the student opens Meine Woche, then Noten, then Profil
Then each tab's screen shows
And only the tab last opened is selected

## Evidence contract

| Outcome                       | Executable evidence                                                       |
| ----------------------------- | ------------------------------------------------------------------------- |
| All four tabs are there       | Tabs labelled "Übersicht", "Meine Woche", "Noten" and "Profil" show       |
| Meine Woche is reached        | The heading "Meine Woche" shows and "Meine Woche" is selected             |
| Noten is reached              | The heading "Noten" shows and "Noten" is selected                         |
| Profil is reached             | The student's name heads the screen and "Profil" is selected              |
| Only the open tab is selected | "Profil" is selected while "Übersicht", "Meine Woche" and "Noten" are not |

## State

Initial state: A demo student (Lena) signed in on the Übersicht
Final state: The same student on Profil, with data unchanged
Side effects: Navigation state only

## Sources

- `apps/app/src/ui/navigation/AppTabs.tsx`
- `apps/app/src/ui/navigation/AppTabs.web.tsx`
- Hauke's decision D83: grades live in a Noten tab, and the profile stays slim
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/root_page.dart:24`
