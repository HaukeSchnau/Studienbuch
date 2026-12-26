# A reset password only signs in for a day

Status: accepted 2026-12-25 (legal thread and orchestrator)

Adding or removing a card, a passkey or a device, changing or removing the address and deleting the account need a sign-in in the last ten minutes, so that nobody with an unlocked phone can quietly do it ([ADR 0025](0025-recovery-without-escrow.md)). A student with one device and a forgotten password could then make no Notfallkarte: "Passwort vergessen?" came only after signing out, which deletes the notebook's key. It now sits beside the password on "Kurz bestätigen", mails its code to the account's own address only, and keeps the key. But whoever holds an unlocked phone usually has its mail app too, and could reset the password to pass that very check.

So for 24 hours after a reset, a sign-in by password does none of this. A passkey or the card still does at once, since the phone's mail doesn't give them away. That holds because the new password makes and confirms no card either. The student's notebook stays open meanwhile, and the app says from when the password counts. Deleting is the one step nobody can take back, and without the address the student can't reset the password from another computer any more. The day leaves them time for exactly that. Whoever has neither and can't wait to delete asks their school, which checks who asks.

The server decides. It writes the time of the reset on the account itself (`auth_user.passwordResetAt`) before the new password works, because the password's own row goes with the address, and a new address brings a new password. Each session keeps how it signed in (`auth_session.way`). A session without a known way counts as one by password. Changing the password with the old one is no reset and doesn't end the wait of an earlier one. The app one release back reads the refusal as an old sign-in and asks to confirm again, until the day is over or the app updates.

Rejected: no reset on a signed-in device, which keeps the trap; and a shorter wait, which a thief who keeps the phone for an evening sits out before the student notices the reset's mail.
