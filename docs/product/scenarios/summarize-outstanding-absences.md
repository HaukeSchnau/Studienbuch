# Show first what an absence still needs

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The dashboard shows the one thing to do next about the student's absences and how many there are. A
missed exam that isn't sorted out comes before an absence that still needs a signature, and among each
the oldest first. The absence screen opens on all of them, over the running school year. How many days and
lessons were missed stands with the term.

## Example

Given a student missed an exam on one day, and two older absences still need signatures
When the student opens the dashboard
Then it shows the missed exam with the teacher to talk to, and says that three things are open
When the student marks the exam as sorted out
Then a way back stays for a few seconds, and the oldest absence to sign takes its place
And the absence screen lists the exam under what is done, with a way back that stays

## Evidence contract

| Outcome                             | Executable evidence                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------- |
| What is open is counted             | The title reads `Fehlzeiten, 3 offen`                                                                    |
| The missed exam comes first         | `Klausur verpasst` shows with the course, the day and `Sprich … bald an, wie es weitergeht.`             |
| It can be sorted out and taken back | `Geklärt` stamps the sheet and offers `Rückgängig`; under `Erledigt`, `Doch noch offen` opens it again   |
| The next one follows                | The oldest absence shows with a line per signature, and `Unterschreiben lassen` for whoever can sign now |
| It converges                        | Two devices that settle the same exam offline agree after reconnecting, and neither shows a refusal      |
| An old absence claims nothing       | An absence noted before exams were kept shows no missed exam                                             |

## State

Initial state: A configured student has a missed exam and two absences without all signatures
Final state: The exam is sorted out on every device of the account
Side effects: Open the exam again before another run

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absense_card.dart:70`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absense_card.dart:81`
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/absences/absense_card.dart:144`
