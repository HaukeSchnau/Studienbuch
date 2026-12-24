# An address added later comes with a password, and the card keeps signing in

Status: accepted 2026-12-24

An account that signed up without an address ([ADR 0030](0030-accounts-without-an-email-address.md)) can add one, change it and take it off again. The address gets the student back into the account when the Notfallkarte is lost, through "Passwort vergessen". It never opens the notebook, which still needs the card, a passkey or a paired device ([ADR 0025](0025-recovery-without-escrow.md)). So adding, changing and removing it end no session and renew no key.

- **The password comes with the address, in one transaction.** A reset would create the missing password anyway, and the app one release back takes a real address to mean a password. An address without one would lock its student out of every step that asks for a fresh sign-in. The two also go together.
- **The card keeps signing in.** Whether a card signs in now depends on the account's card login, no longer on the missing address (`CardLogins.signsIn`). Otherwise a new card would have left the old card's login working. This amends ADR 0030, where only an account without an address has a card login.
- **An address counts as a way in only with its password.** Every account that keeps a passkey or a card that signs in may take its address off, also one that signed up with it. Hauke confirmed that rule on 24 December (D132). It lives in `AccountAddress.mayRemove` alone.
- **Better Auth's two change routes mail and check the code.** They keep it under `<current>-<new>`, which two pairs of addresses with hyphens can share, so the code we store also names the account and the new address. Better Auth's own write of the address is switched off, because it comes after the account's lock.
- **The old address gets one notice, sent last in the transaction that takes it off.** The address goes once the mailer has the notice, as the privacy notice will say, and whoever adds their own address to a stolen, unlocked phone can't replace the student's silently. While no mail goes out, a change or a removal is refused. An address that takes no mail goes without a notice.
- **`/unlink-account` is closed.** With two logins on one account it would delete either one without the last-way-in check and without the renewal [ADR 0043](0043-removing-a-way-in-renews-the-key-in-the-same-transaction.md) asks for.

What this costs: a thief with the unlocked phone or the card can add an address and keep a way into the login after the phone is removed. They read no notebook with it. The fresh sign-in, the address shown in the profile and its removal are the defenses.

Reasoning: [add-email-later.md](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/add-email-later.md).
