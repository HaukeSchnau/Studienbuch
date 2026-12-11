# Review courses from another semester

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Noten shows one Halbjahr at a time (D83). A "Halbjahr" switch offers each term with courses, and
as outlined pills the ended ones without, in which the student's Jahrgang of that time had courses
(record-past-term-courses.md). It shows once it has two pills, and the chosen one stays in the
address. Without one there, Noten opens on the term with courses that holds today, else the latest
one that has begun, else the earliest. Each term shows only its own courses, and a term with a grade
scale its own Semesterschnitt.

## Example

Given a student with course choices in the previous and the current Halbjahr, with different courses
When the student opens Noten and picks the previous Halbjahr
Then the previous Halbjahr is selected and named under "Noten"
And only its courses and its Semesterschnitt show

## Evidence contract

| Outcome                      | Executable evidence                                                           |
| ---------------------------- | ----------------------------------------------------------------------------- |
| The current term comes first | The current Halbjahr's pill is selected and its own course shows              |
| The switch picks a term      | The previous Halbjahr's pill is selected, and its name shows under "Noten"    |
| The term's own content shows | Its course shows under "Kurse", with its "Semesterschnitt"                    |
| Terms don't mix              | The course only the current Halbjahr has is absent                            |
| One term needs no switch     | With a single term's choice and no ended term without one, no switch shows    |
| Missing terms are outlined   | An ended term without courses shows as an outlined pill, never selected first |

## State

Initial state: A student with two terms' course choices on the points scale and grades in both, on the Übersicht
Final state: Noten shows the previous Halbjahr; data is unchanged
Side effects: Navigation state only

## Sources

- `apps/app/src/features/grades/GradesScreen.tsx`
- `apps/app/src/features/grades/Gradebook.ts` (`terms`, `missing`)
- Hauke's decision D83: grades live in a Noten tab, and the profile stays slim
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/profile/profile_page.dart:32`, where the
  switch sat in My Profile
