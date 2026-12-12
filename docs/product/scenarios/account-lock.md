# An operator locks a student's account

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

An operator locks an account whose password, passkey or Notfallkarte someone else may hold. The lock
signs out every device at once. Each device keeps its entries, says its sign-in has expired, and
still takes new entries, which wait on the device. Every way in (password, passkey, Notfallkarte, a
code mailed to sign in) is refused with one sentence that sends the student to their school, until
the operator unlocks. Next to that sentence, a device that holds the account links to its id under
Profil → Diagnose, "Konto-ID", which the student passes on to the school. "Passwort vergessen?" still works during the lock: the student sets a new
password by mailed code, but it signs nobody in until an unlock admits the password. An unlock for
one way in admits only that way, and every other way is still refused. A command for a way the
account doesn't have changes nothing. After a full unlock, the student signs in as before, and what
the devices wrote during the lock reaches every device.

## Example

Given a student signed in on devices A and B, online
When the operator locks the account
Then device A says "Deine Anmeldung ist abgelaufen. Deine Einträge bleiben auf diesem Gerät …"
and still shows the student's entries
When the student adds a homework entry on device A
Then device A lists it
When the student signs in again on device A
Then "Dein Konto ist gesperrt. Wende dich an deine Schule. …" shows, and nothing else changes
When the operator unlocks the account and the student signs in on device A and on device B
Then both devices list the homework entry written during the lock

## Evidence contract

| Outcome                                      | Executable evidence                                                                                                                                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The lock signs every device out              | `LockoutsCommand.test.ts`: "locks an account after a dry run, ends its sessions, …"; `account-lock.e2e.ts`                                                                                                                                            |
| A signed-out device keeps its entries        | `LockoutsCommand.test.ts`: the lock tells no device to wipe itself (`wipes: []`); `Deletion.test.ts` (app): "a device whose session ends because its account was deleted or it was removed forgets it; any other end keeps it"; `account-lock.e2e.ts` |
| Every way in is refused while locked         | `Auth.test.ts`: "refuses every way into a locked account with its reason, and none after unlock"                                                                                                                                                      |
| The refusal sends the student to the school  | `Account.test.ts` (app): "says the server failed rather than that the device is offline, or locked the account"; the sentence is `Account.sentence["account-locked"]`; `account-lock.e2e.ts`                                                          |
| The locked device shows its account id       | `account-lock.e2e.ts`                                                                                                                                                                                                                                 |
| An unlock for one way admits only that way   | `Auth.test.ts`: "admits only the way an unlock names, and a new password from its session, until a plain unlock"; `account-lock.e2e.ts` (the way it names)                                                                                            |
| An unlock for a way the account lacks fails  | `AccountsCommand.test.ts`: "removes the device a student names …, locks, unlocks for one way in, and locks every way again"; `account-lock.e2e.ts`                                                                                                    |
| A password reset stays open during the lock  | None yet                                                                                                                                                                                                                                              |
| Entries written during the lock arrive after | `account-lock.e2e.ts`                                                                                                                                                                                                                                 |

`account-lock.e2e.ts` locks and unlocks through the `Dev` RPCs, which call the console's code. Its
student signs in with a Notfallkarte only, so it shows the way an unlock names admitted, not the
other ways still refused, and it has no password to reset.

## Open

- A device that held the key before the lock doesn't get the renewed key from its card sign-in
  after the unlock, when another device renewed the key first. The lock left that device's own seal
  out of the renewal (`KeyStore.listed` lists a device wrapper only while its session lasts), and on
  a device that holds the older key, `settleCard` in `NotebookKeys.ts` takes the card's `stale`
  answer as a refusal, where `unlockWithCode` takes it as a key renewed elsewhere and recovers with
  the card. So the device says "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel
  bekommen …", and its entries from the lock arrive only after the student types the card once more
  under "Entsperren". `account-lock.e2e.ts` waits for the first device's renewal, then takes that
  step and checks the notice, so a fix fails it until the step goes.

## State

Initial state: One student signed in on two devices, online
Final state: Unlocked; both devices signed in with every entry, including the one written while locked
Side effects: The lock makes the account's key renewal due; the first device to sign in renews it

## Sources

- `docs/operations/incident-response.md`, "Lock an account"
- ADR 0047
- `apps/app/src/features/account/Account.ts` (`sentence["account-locked"]`)
- `apps/app/src/features/keys/AccountNotice.tsx` (the expired sign-in)
