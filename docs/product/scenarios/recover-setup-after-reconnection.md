# Recover setup after reconnection

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

Signing up needs the network once, for the Zugangscode and the account. A code refused for want of a
connection stays in the field, so back online the same code goes through without being typed again.
Once the device has pulled its notebook's and its school's first rows, the first start's name and
course answers need no network: the device keeps them and sends them when it can.

## Example

Given "Willkommen!" offline, where a whole code was refused for want of a connection
When the network returns and the student presses "Weiter"
Then "Konto anlegen" opens with the code's school named
And the student never typed the code a second time

## Evidence contract

| Outcome                          | Executable evidence                                                               |
| -------------------------------- | --------------------------------------------------------------------------------- |
| The offline refusal is explained | "Keine Verbindung zum Server. Für den Zugangscode brauchst du einmal Internet."   |
| The code survives the outage     | The field labelled "Zugangscode" still holds it after the network returns         |
| Back online, the code goes on    | "Weiter" leads to "Konto anlegen" with "Demoschule am Wiesengrund, Schülerzugang" |

## State

Initial state: Signed out on "Willkommen!" with the demo school's code typed, the device offline
Final state: Online on "Konto anlegen", with a reservation for the code that expires unless a sign-up uses it
Side effects: None on the code's uses: redeeming the code consumes none

## Sources

- `apps/app/src/features/account/WelcomeScreen.tsx`
- `apps/app/src/features/onboarding/OnboardingState.ts` (the first start's draft and writes)
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/features/setup/forms/license_form.dart:37`, the
  licence form's network notice this replaces (D75)
