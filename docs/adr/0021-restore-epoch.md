# Restore epoch

Status: accepted 2026-10-29

[ADR 0025](0025-recovery-without-escrow.md) supersedes the re-send of key operations at the end of the first paragraph: M1 doesn't re-send them after a restore, and M3 designs the re-send with its local queue.

[ADR 0042](0042-after-a-restore-devices-wait-for-snapshots-and-settle-what-the-server-confirmed.md) says what the device does until each space's snapshot arrives: it keeps the base rows on screen, and holds encrypted writes based on a row version.

The server's database has a restore epoch, `syncEpoch`: a random id written when the database is created and rewritten by every restore, combined with PostgreSQL's system identifier and timeline, so a restore that skips the rewrite still changes it. Every push and pull carries the device's epoch. On a mismatch the server answers `Sync.EpochChanged` with the client's last mutation id as the restored database knows it. The device drops its base rows and cursors, moves its settled commands above that id from a 7-day history back into the outbox, takes a new client id if the history doesn't reach that far, and pulls every space again. The history also keeps what settled under the client ids the device used before its current one. For each, the device asks the restored server how many commands it counts there, with a push of none, and sends those above that count first, under a new client id. It also re-sends the key operations of those 7 days through `Keys`.

A restore rewinds space versions and last mutation ids. Without the epoch, devices would skip rows that reuse version numbers they think they hold, and drop commands the server forgot as confirmed. What the epoch can't bring back: a command older than 7 days, and one from a device that never comes online again.

Reasoning: [sync.md, backup restores and the epoch](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/sync.md#backup-restores-and-the-epoch).
