# Preserve completed setup across relaunch

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

"Fertig" ends the first start: it stores the student's name and "volljährig" in the notebook and the
Jahrgang, Klasse and courses as the term's course choice, required courses included. From then on
every start in the same term opens the tabs, greets the student by name and lists the chosen
courses, without asking again. The course step comes back only when the choice is refused, when a new
term with courses or classes begins without one, or when the Jahrgang had no course yet at "Fertig" and
now has one to choose.

The first start closes with "Fertig, <name>!", whose "Studienbuch öffnen" leads to the tabs. It shows
once: after a restart, a new term's choice or an edit the tabs open directly.

What it says about the timetable is true at that moment, and stays while the page is open:

- "Dein Stundenplan ist drin." once the device holds a lesson of the student's courses from today on.
- "Dein Stundenplan fehlt noch. Er erscheint von selbst, sobald er in Studienbuch bereitsteht." when
  the school's data has arrived whole without a timetable, as the server's last word also offline.
- Nothing about it when neither is certain after 2.5 seconds, as offline before the lessons came, or in
  holidays whose first lessons the school hasn't published.

## Example

Given a new account on the demo school's course step, with a name, Biologie and Kunst chosen
When the student presses "Fertig" and "Studienbuch öffnen", and starts the app again
Then the Übersicht greets the student by that name
And Noten lists Deutsch and Geschichte, which need no choice, with Biologie and Kunst

## Evidence contract

| Outcome                     | Executable evidence                                                               |
| --------------------------- | --------------------------------------------------------------------------------- |
| The first start ends        | "Studienbuch öffnen" leads to the tabs, not to "Wie soll die App dich nennen?"    |
| The name survives a restart | After a restart, the Übersicht's heading reads "Moin, <name>!"                    |
| Required courses survive    | Noten's "Kurse" lists Deutsch and Geschichte, which the course step never offered |
| The chosen courses survive  | Noten's "Kurse" lists Biologie and Kunst, not Chemie                              |

## State

Initial state: A new account at the demo school, signed in, on the first start's course step, online
Final state: The profile and the course choice are stored and synced; the first start is done
Side effects: Uses a new account per run, which spends one use of an access code

## Sources

- `apps/app/src/features/onboarding/Onboarding.ts` (`next`)
- `apps/app/src/features/onboarding/OnboardingState.ts` (`finish`)
- `packages/core/src/notebook/Enrollment.ts`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/setup_store.dart:137`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/router.dart:19`
