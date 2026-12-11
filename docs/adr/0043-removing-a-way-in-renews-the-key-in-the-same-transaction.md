# Removing a way in renews the key in the same transaction

Status: accepted 2026-12-12

A student removes a device, passkey or Notfallkarte through one call that ends the sessions, deletes the passkeys with their notebook wrappers and the card with its login, and renews the root key with a rotation the device built from the list it showed ([ADR 0036](0036-renewal-opens-the-next-key-epoch.md)). When the removing device holds the key, one transaction leaves no moment in which a renewal is due and another device, or a thief with a fresh session, renews or adds a wrapper first, and the server's `Stale` makes the renewal seal to exactly the confirmed list. Only such a call removes a passkey or the card, so a sign-in without the key, which may be the thief's, can remove devices but never every way back to the notebook. The call also drops every passkey link (`prf` wrapper) that a device the student keeps didn't make, or whose passkey is gone: the server can't tell whose a link is, a thief can add one under the student's credential, and the passkey links itself again on its next use. Every removal renews, even of a passkey that only signs in: one rule is easier to trust than a judgement of what a method could open, and a renewal costs one key epoch. While a renewal is due, the server takes no new passkey or card wrapper; only a card staged before can still be typed back, from the session that staged it. Passkeys are removed only here, under the account lock, so two removals can't leave an account without an address with no way in; Better Auth's delete route refuses.

Rejected: a separate "confirm" call before an automatic renewal, which leaves the race; pre-ticking what the removed device added, which would remove the student's own synced passkey made on the lost phone; and one tick per passkey link, a judgement students can't make.

What this leaves out: a thief who holds the key and can sign in fresh can remove the student's ways in first.

Reasoning: [ways-in.md](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/ways-in.md), sections 1 to 3.
