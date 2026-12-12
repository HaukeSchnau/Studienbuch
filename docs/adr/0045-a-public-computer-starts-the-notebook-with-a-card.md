# A public computer starts the notebook with a card

Status: accepted 2026-12-12 (QA 12.12. F2, Q1)

A public computer keeps an account's session, secrets and database in the tab's memory ([ADR 0030](0030-accounts-without-an-email-address.md)). Until now it started no notebook key, so a sign-up there with the Notfallkarte ended on a locked Übersicht, and the key started on the student's own device at the card's first sign-in. A student at a school computer often has no own device at hand, so a public computer now starts the key when a card waits in the tab: a card sign-up's, or a card typed to sign in to an account that has no key yet. The same step that publishes the key sends the card's wrapper, so the card is the key's way back once the tab is gone, and the student goes from the read-back straight to the first start. The tab keeps its device seed in memory like the key, and the device wrapper `Keys.init` needs stops counting once its session ends ([ADR 0039](0039-a-device-is-a-session.md)).

Without a card, as for an email account, a public computer still starts no key (`NotHere`) and tells the student to set the notebook up on their own device: a key there would have no way back once the tab closes.

What this costs: closing the tab after the key went out and before the card's wrapper did, which takes two more requests, or longer when the network drops in between, leaves the account with a key nothing opens. So a public computer asks before its tab closes while a card waits in it, as it does while changes wait, and the card step asks anyway. Rejected: a `Keys.init` that takes the card's wrapper in place of the device wrapper, which would close that gap in one transaction but changes the key server for a moment the warning already guards.
