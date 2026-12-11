# Compose feedback from Profile

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The student can start a feedback email from Profile with the operator's address, the subject,
an opening and the app's version already filled in. The text goes from the student's own mail
app, so it never passes the Studienbuch server.

## Example

Given a configured student has opened Profile and an email app is available
When the student chooses Feedback
Then an email composer opens for the operator's address
And the feedback subject, opening text and app version are prefilled

## Evidence contract

| Outcome                                                                      | Executable evidence                                                                                         |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `FEEDBACK_COMPOSER_OPENED` — the action leaves the app for email composition | The platform email composer is visible after selecting `Feedback`                                           |
| `FEEDBACK_RECIPIENT_PREFILLED` — feedback has the correct destination        | The recipient is `info@urbs.one`                                                                            |
| `FEEDBACK_CONTEXT_PREFILLED` — the message is recognizable as app feedback   | The subject is `Feedback zum Studienbuch`, the text begins with `Moin,` and ends with the installed version |

## State

Initial state: A configured student has Profile open and the test device has a deterministic email-composer handler
Final state: An unsent feedback draft is open in the platform email composer
Side effects: No email is sent; the draft may be discarded during fixture restoration

## Sources

- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/profile/top_panel.dart:35`
- `app:apps/app/src/features/profile/Feedback.ts`
