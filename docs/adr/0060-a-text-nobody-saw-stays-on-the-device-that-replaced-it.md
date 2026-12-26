# A text nobody saw stays on the device that replaced it

Status: accepted 2026-12-25, adds to [ADR 0020](0020-last-arrival-wins-on-the-same-field.md)

When two devices change the same field, the edit that arrives last wins (ADR 0020). For a tick or a date that is fine, as one tap sets it again. A text or a signature was gone for good, and nobody was told: a sealed command that runs again on newer rows counts as applied, whatever it took away (ADR 0023).

Last arrival still wins. But a table names the fields a student writes or draws (`keeps`), and when a run on newer rows replaces or deletes one the student had not seen, the device that ran it keeps the lost value as a card. It also keeps its own value where the run left it out, as a second signature of the parents. The student restores it or lets it go. Sync never waits for that.

The device compares four states of the row: as the student saw it, as they left it, and before and after the new run. Only the device can do this, since the server reads no text. It knows every case in which two devices changed one row, because the server answers `Stale` to a write whose base moved, and the command then runs again. The lost value goes into a table of its own (`sync_replaced`), in the transaction that settles its command. An older build after a rollback ignores that table, where it would have shown a row among the refused commands as "nicht übernommen".

A card holds the whole row and names the part that was lost, so it brings back an entry deleted since. It never writes a whole entry over one that is back, which would lose what that holds since. If another device brought the entry back first, that one stays and gets the card's photos, and each text or signature it differs in stands on a card of its own. A card for a single text brings that text only. The engine's restore knows no rule of the domain, so a card checks one before it offers to restore: an absence stays deleted while another holds its lessons. The newest value of an entry and part replaces the older one. A card goes after 90 days, once its entry holds the value again, and with its notebook. It never leaves the device.

Photos ([ADR 0058](0058-photos-sync-as-encrypted-blobs.md)) are added and removed one by one, so only a delete can take an unseen one along, and then the entry gets a card like any other. The device keeps a card's files. The server deletes a file 32 days after no entry names it, so an entry taken back later may come without a photo this device never had. Its text comes back either way.

What it costs. The other device learns nothing until the student restores the value. **After a restore of the server, a text that is replaced before the device has settled what waited gets no card:** the restored rows are older, and a text the student saw and replaced would look like another device's. An app from before this one overwrites as silently as it always did.

Rejected: refusing the command, which would stop a student who did nothing wrong and lose their text instead. Both texts in the row, which needs a second field for each and, for signatures, room in a 32 KiB row and a rule for which one a teacher signed under. A field merge of texts, which can join two halves into a sentence nobody wrote.
