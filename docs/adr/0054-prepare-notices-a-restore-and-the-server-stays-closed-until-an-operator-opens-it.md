# prepare notices a restore, and the server stays closed until an operator opens it

Status: accepted 2026-12-25

[ADR 0021](0021-restore-epoch.md) said that a restore which skips rewriting the epoch still changes it, because the epoch carries PostgreSQL's system identifier and timeline. That holds for a restore onto another server and for one to a point in time. It doesn't hold for the most likely one, a nightly dump written back onto the same server: the epoch stays the same, and no runbook had the step that rewrites it. Tested with real dumps on 25.12.2026, devices then lose data without a word.

The devices' second guard hid how much. A pull also answers `EpochChanged` when a device is ahead of the server, by a space's version or by its own last command. That catches many devices, but not these, once new writes have used up the version numbers the restore took back:

- **A device that only reads.** It keeps the school's old plan and never gets the next change, because the next change has a number the device believes it holds.
- **A device whose first command came after the backup,** in the app one that signed in since: every device writes its name when it first holds the key. The server doesn't know its client id and answers `ClientUnknown`, so the device takes a new id and never sends its settled entries again. The student still sees them as saved.
- **A device with an edit based on such a number.** The server accepts it over another device's write that neither of them saw.

So `prepare` recognises a restore itself, and no step by hand is left. Each start records the epoch and the mark of `sync_epoch`, which is the table's OID with its row's `xmin`. PostgreSQL gives a new mark whenever a dump is written back, into the same or a new database or as rows only. A restart, `VACUUM FULL` and a deploy keep it. When the epoch or the mark differs from every recorded start, `prepare` writes a new id and a new row into `restore_start` in one transaction, so a run that stops on the way leaves the restore for the next one. Everything that follows a restore reads that row: devices through the epoch, and the 35 days in which key renewals wait for a fresh sign-in. The row also holds the backup's last heartbeat, which says until when its data goes.

**The server stays closed after a restore.** The Geschäftsführer approves the reopening together with the notice to the school, and devices may connect only once the notice is out. The host would open the server by itself: every push to `main` deploys it, and a restart runs `serve` without `prepare`. So:

- `prepare` fails after a restore until an operator opened it, and the host then never reaches `serve`. Calder repeats a failed deploy by itself, so each further run finds the same restore and writes nothing. The error names the restore and the command that opens the server, and the log before it says when the backup was made, how many accounts each school has, and whether changes are lost for good because the backup is older than the 7 days devices can send again.
- `serve` refuses a database that `prepare` hasn't noticed or nobody opened.
- `console restore open` prints the same report, and opens the server with `--confirm`.

A server that runs while its database is replaced keeps answering, because only a start checks. The runbook therefore stops it first.

A false alarm would make every device fetch everything again and hold key renewals for 35 days. So a database that a release before this one started gets its mark without counting as restored. The cost: a backup made before this release looks the same, and needs the rewrite by hand that [restore.md](../operations/restore.md) names, until the last such backup is gone after 31 days. A database that holds an epoch but no recorded start counts as restored, because backups from before 12.12.2026 look like that. A dev instance or preview that nobody prepared since then closes too, once, and `console restore open --confirm` opens it.

What `prepare` can't notice is an old copy of PostgreSQL's data files, because nothing inside the database differs. We restore from the nightly dumps. The planned list of deletions, kept outside the database, will show that case too.

The alternative was a step in the runbook that rewrites the epoch. It costs nothing to build and fails on the day someone forgets it, which is the day after an outage.
