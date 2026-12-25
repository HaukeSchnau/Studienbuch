# A Notfallkarte counts once the student confirms it

Status: accepted 2026-12-25. Changes [ADR 0035](0035-a-new-card-counts-once-typed-back.md) for accounts with an email address and for first cards.

The server took a Notfallkarte as the student's the moment a device made it. A lost answer on a public computer left the old card dead and the new code in a closed tab. A code shown on one device and never written down read as "Abgesichert" on the others. "Fertig" went through for a card another device had replaced. Now a new card opens the notebook at once, beside the account's others, and counts for nothing. Once the student says that they have it, or types its code on a new device, it becomes the account's only card and the others retire. The first one confirmed wins, and the device that shows another one says so.

Both cards open until then, because either may be the only one the student has: they may have thrown the old card away, or closed the app after writing the new code down. The price is that whoever found the old card can use it until the student confirms the new one, so the screen says that it still opens. An email account's card signs in nowhere, so a finder also needs the account.

A card that takes over another card's sign-in still waits as ADR 0035 describes: it opens nothing until it is typed back, since two cards that sign in would double what a finder can do. An account's first card has none to take over from, so it opens and signs in at once, also beside another first card on a second device. Confirming one of them signs out no device, unless somebody signed in or opened the notebook with one that retires (`auth_account.used`): it may have been whoever found it, with a client that never confirmed it, so then every other device is signed out, as when a card that counted retires.

`key_wrapper.unconfirmed_login` holds the hash of the login that confirms the card and is empty once it is confirmed. So no device can confirm a card without knowing its code. Confirming needs a fresh sign-in ([ADR 0025](0025-recovery-without-escrow.md)): it retires the older card, and a new key that has a card to go to leaves the passkeys out ([ADR 0043](0043-removing-a-way-in-renews-the-key-in-the-same-transaction.md)). Only an account's first way in takes nothing away, so the session that made that card may confirm it later. A word that comes when the sign-in is too old isn't kept: the app says so, and the student gives it again after signing in, with the code in view. Only on a public computer it waits for the next sign-in, since the card may be all that opens the notebook there. A card that waits still shows and can be removed, or a thief could add one unseen. Only a confirmed card counts as a last way in.

The app one release back says nothing about confirming, so its cards count at once and retire the old one, as before.

Rejected: letting only the old card open until the new one is confirmed, which leaves a student who closed the app with a code that opens nothing; and a warning on each screen in place of the mechanism, which keeps the loss.

What this leaves out: a restore of the server to before the confirmation takes it back. The card still opens, and it counts again once its device or its code confirms it.
