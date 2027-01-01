# Restoring a backup of beta's database

Each step that writes needs the Geschäftsführer's go at the time (AGENTS.md, "The four ways to hurt
yourself", rule 4), `restore open --confirm` included, except after [a proven false alarm](#when-the-server-closes-by-mistake). Devices keep working offline the whole time, and send what the server lost once it is back.

`prepare` notices the restore by itself, tells every device, and keeps the server closed until you
open it ([ADR 0054](../adr/0054-prepare-notices-a-restore-and-the-server-stays-closed-until-an-operator-opens-it.md)). It also deletes again what was deleted since the backup: accounts,
email addresses and ended schools ([ADR 0059](../adr/0059-a-deletion-survives-a-restore.md)). It can do that only if
the server is stopped first and the whole database comes back, never single tables.

Restore only when nothing else helps, take the newest backup that works, and keep the server closed no
longer than the steps need.

## Steps

1. **Hold every merge to `main`.** A push to `main` deploys beta even while it is stopped, and would
   start it on a half-restored database. Calder's queue merges green pull requests by itself, so:
   - `calder merge studienbuch` lists the queue. Cancel each running run in it with
     `calder cancel <run>`. Close each pull request whose run already passed, and note its number.
   - Wait until `calder runs studienbuch` shows no `push to main` planning or running, and
     `calder projects` no `retry` for studienbuch. When the newest run of `main`'s head failed on
     the way to beta, Calder repeats it by itself, after 10 minutes and then after twice the wait
     each time, up to 6 hours.
   - If there is a `retry`, end it now, while beta's name still has the old database:
     `calder rerun <that run>` and at once `calder cancel <that run>`, since Calder doesn't repeat a
     cancelled run. Then look at `calder projects` again. There is no pause for a single project.
     This comes from reading Calder's `Delivery.ts` on 25.12.2026; nobody has tried it.
   - Tell everyone who queues pull requests.
   - Note whether the import is paused:
     `ssh srv-2 sudo -n fleet console studienbuch-beta import status`.

   Don't start between 23:40 and 02:30. The nightly dump and the backup run then, and either could
   save a half-restored database or block the swap in step 6.

2. **Stop the server,** and note when it stopped or died, for step 7. This also keeps the last
   heartbeat in the restored database the backup's own.

   ```sh
   ssh srv-2 sudo -n fleet stop studienbuch-beta
   ```

3. **Fetch the backup** into memory. In `/var/backup/fleet` the nightly dump would overwrite it. On
   srv-2, as root:

   ```sh
   restic-studienbuch --no-lock snapshots
   install -d -m 700 -o postgres /run/studienbuch-restore
   restic-studienbuch --no-lock dump <snapshot> /var/backup/fleet/fleet-studienbuch-beta.dump \
     > /run/studienbuch-restore/night.dump
   chown postgres /run/studienbuch-restore/night.dump
   ```

4. **Restore beside the old database,** under another name, so that no deploy ever meets an empty one
   under beta's. Don't use `--clean` on the old one: tables from migrations newer than the backup
   would stay. A name that starts with `fleet-` would go into the nightly backups. The `revoke` comes
   before any data, because PostgreSQL lets every role connect to a new database, and the previews'
   roles are on the same server. Renaming keeps it. As `postgres`:

   ```sh
   psql -X -v ON_ERROR_STOP=1 -d postgres \
     -c 'create database "restored-studienbuch-beta" owner "fleet-studienbuch-beta"' \
     -c 'revoke connect, temporary on database "restored-studienbuch-beta" from public'
   pg_restore --exit-on-error --single-transaction \
     -d restored-studienbuch-beta /run/studienbuch-restore/night.dump
   ```

5. **Only for a backup from before ADR 0054 reached beta,** rewrite the restore epoch by hand.
   `prepare` can't tell such a backup from an ordinary deploy, and logs "The database had no restore
   mark yet". `calder runs studienbuch` says when it was deployed; 31 days later no such backup is
   left, and this step can go.

   ```sh
   psql -X -v ON_ERROR_STOP=1 -d restored-studienbuch-beta \
     -c 'update sync_epoch set id = gen_random_uuid() returning id'
   ```

6. **Swap the two databases.** First see whether an earlier restore left its old database, because its
   name would make the swap fail:

   ```sh
   psql -X -At -d postgres \
     -c "select datname from pg_database where datname = 'before-restore-studienbuch-beta'"
   ```

   If this prints the name, **there was an earlier restore: note it for step 8.** Don't drop that
   database now. Add today's date and the time to its name, so that the name without them always means
   the database from before this restore:

   ```sh
   psql -X -v ON_ERROR_STOP=1 -d postgres -c "alter database \"before-restore-studienbuch-beta\"
     rename to \"before-restore-studienbuch-beta-$(date +%F-%H%M)\""
   ```

   Then swap, in one transaction:

   ```sh
   psql -X -v ON_ERROR_STOP=1 --single-transaction -d postgres \
     -c 'alter database "fleet-studienbuch-beta" rename to "before-restore-studienbuch-beta"' \
     -c 'alter database "restored-studienbuch-beta" rename to "fleet-studienbuch-beta"'
   ```

   If something is still connected, both keep their names. Find out what it is. If a deploy started
   the server again, stop it (step 2).

7. **Deploy, which fails on purpose:** `calder rerun --force <the last run of main>`. `prepare`
   notices the restore, repeats the deletions since the backup and stops the deploy, so beta stays
   closed, also when a push to `main` slips through. The deploy's error says "The database was
   restored from a backup, so the server stays closed on purpose". Another error means that not every
   deletion was repeated for sure: go to "[When deletions weren't
   repeated](#when-deletions-werent-repeated)" first. Calder repeats the failed deploy by itself and
   `CalderStepFailing` fires: neither is a fault, and each run finds the same restore again.

   ```sh
   ssh srv-2 sudo -n fleet console studienbuch-beta restore open
   ```

   opens nothing and prints when the backup was made, whether changes are lost for good, from which
   list the deletions were repeated, and how many accounts each school has.

   **Compare the list's time with the time the server stopped** (step 2). The server renews the list
   every hour and within a minute after a deletion. If the list is more than an hour older, it had
   stopped working before the server did, and deletions from between the two are lost: go on as in
   "[When deletions weren't repeated](#when-deletions-werent-repeated)", point 2.

   If it says that the server isn't closed, `prepare` didn't notice
   the restore, and the server is running: stop it again (step 2), run step 5's statement on
   `fleet-studienbuch-beta`, and deploy again.

8. **Get the reopening and the notice to the school approved together** by the Geschäftsführer, with
   the numbers of step 7. The notice goes out by email, with a call. If the Geschäftsführer can't be
   reached, beta stays closed. Devices keep working offline.

   **If an earlier restore was less than 35 days ago, beta stays closed until the Geschäftsführer and
   the Urbs legal thread have been asked about it,** because deletions that it repeated may be missing
   from the list. If step 6 found a database of an earlier restore, there was one. If not, it may have
   been dropped already. Then look in the database from before this restore, since the backup may be
   older than the earlier one:

   ```sh
   ssh srv-2 "sudo -n -u postgres env PGOPTIONS='-c default_transaction_read_only=on' \
     psql -X -d before-restore-studienbuch-beta \
     -c 'select started_at, opened_at from restore_start order by started_at'"
   ```

   The oldest row is the server's first start. Every later row is a restore or a false alarm, and both
   count. If that database is gone, or you can't tell, ask too.

9. **Repeat what the restore took back,** as far as the console can while the server is closed:
   removed devices and locked accounts ([incident-response.md](incident-response.md), "Before
   reopening after a restore"). `prepare` has repeated the deletions. Only a school whose deletion was
   still running when the database was lost may be back: run `school exit delete` for it again
   ([school-exit.md](school-exit.md)). If the import was paused in step 1,
   pause it again with `import pause --by <you>`, or it logs in to WebUntis once the server starts.

10. **Open and deploy,** once the notice is out and with the Geschäftsführer's go for this command:

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta restore open --confirm
calder rerun --force <the last run of main>
```

`fleet status studienbuch-beta` then says `active (running)`. Devices hear of the restore when
they connect, and key renewals wait 35 days for a fresh sign-in.

11. **Clean up.** Let merges go again: reopen what you closed and queue it with
    `calder merge studienbuch <n>`. Delete `/run/studienbuch-restore`. Drop `before-restore-studienbuch-beta` once
    nobody needs it, at the latest 35 days after the restore, since it holds what the backups no
    longer may. One that step 6 renamed goes now, or earlier if the restore that left it was 35 days ago.

## When the server doesn't start

The last lines of the deploy's error or of `fleet logs studienbuch-beta` name one of these reasons:

- "the server stays closed on purpose": it waits for step 10. If nobody restored anything, see
  ["When the server closes by mistake"](#when-the-server-closes-by-mistake).
- "the list of deletions can't be read in full", or "a school whose AVV date is another one here": see
  the next section.
- "`prepare` hasn't noticed yet": the database came back and `prepare` hasn't run since, as when
  someone started the unit by hand. Go on with step 7.

## When deletions weren't repeated

Until they are, accounts may be back whose owners deleted them, so the server stays closed. `prepare`
repeats what it can read and logs what is missing just above its last line. Find out why, then deploy
again: each run takes up where the last one stopped.

1. **What the log says, and what to do:**
   - `reason: "unavailable"`: the store at Scaleway doesn't answer. Wait and deploy again.
   - `reason: "off"`: the server has no keys for the list. Check `DELETIONS_*` in its environment.
   - `reason: "no marker"` or `"not ours"`: the marker is gone, or was sealed with another key. Check
     that bucket and `DELETIONS_ENCRYPTION_KEY` are beta's.
   - `missing`, `unreadable` or `putBack`: somebody deleted or changed objects in the bucket, or put an
     old one back, which isn't repeated. Only the server writes there, so treat it as an incident ([incident-response.md](incident-response.md)).
   - `markerBeforeBackup`: the server couldn't write to the list when the backup was made, and never
     again after that. Or somebody put an old marker back, which is an incident.
   - `backupTooOld`: the backup is older than 32 days, or holds no heartbeat, so entries since then
     have expired.
   - `failed`: the log names each entry that failed, with the kind of failure. Everything else is done.
   - **Another AVV date:** the line names the school with `listed`, the day in the list, and `here`,
     the day in this database, which `access avv show --school <id>` prints. Compare both with the
     signed AVV. If `listed` is right, the backup is from before someone corrected the day: set it with
     `access avv record --school <id> --signed-on <listed> --by <you>` (`access avv clear` if `listed`
     is `none`) and deploy again. If `here` is right, the school signed a new AVV after its end:
     leave it, and go on with point 3.
2. **If the list can't be made whole,** and the database from before the restore still exists, repeat
   the deletions by hand, in this order:
   - **The schools that ended since the backup,** with their original days ([school-exit.md](school-exit.md), "A restore within
     35 days"). They come first, because the next step dates an account's photos to today. This deletes
     an account whole when the backup names no other school for it, so first compare with the old
     database which accounts another school had kept.
   - **The accounts whose `auth_user.id` is missing there:** `accounts delete` for every school `accounts show`
     names, with the incident's id as `--instruction`, which it records.
3. **Opening without the list** is the Geschäftsführer's decision. Before the opening, tell the Urbs
   legal thread, and write the decision into the incident record. Then, in step 10:

   ```sh
   ssh srv-2 sudo -n fleet console studienbuch-beta restore open --confirm --without-deletion-list
   ```

   This holds for this restore only. Accounts deleted since the backup are back, and an old phone that
   is still signed in can use one again. **The first deploy that can read the list deletes them again,
   with everything entered until then,** and logs "Repeated the deletions made since the backup". The
   longer that takes, the more goes with them, so deploy again as soon as the list can be read. What
   came later stays: a new address, or a school that admitted the account again.

   An ended school goes the same way, unless its AVV has another day here. Then every deploy logs both
   days, and `StudienbuchDeletionListDiffers` keeps firing. If `listed` is right, set it with
   `access avv record` and deploy again. If the school signed a new AVV since, leave it and silence the
   alert: both end when the entry's 32 days are over. `schoolsHalfway` in the log names a school whose
   deletion had stopped halfway: run `school exit delete` for it and deploy again.

For a backup from before the list existed, which is possible for its first 31 days, point 2 is needed
too: the list doesn't know the deletions from before it.

**When Studienbuch is shut down for good,** empty the list's bucket by hand. Scaleway's rule deletes an
object 33 days after it was written, which can be later than 35 days after the deletion if the store
had an outage.

## When `StudienbuchDeletionListDiffers` fires

Once an hour the server compares the list of deletions with its database, and one side has an entry
that the other lacks. The server goes on running and deletes nothing because of it. **What matters at
night is whether deleted accounts are back.** Looking is safe. Every step that changes something needs
the Geschäftsführer's go (Hauke), and says so.

1. **Read the log** of the last hours:

   ```sh
   ssh srv-2 "sudo -n fleet logs studienbuch-beta --since '3 hours ago'" | grep -A 6 'list of deletions'
   ```

   `unknown` counts entries that only the list has, `missing` those that only the database has.

2. **Read whether a repeat still waits.** On srv-2, as `postgres`:

   ```sh
   PGOPTIONS='-c default_transaction_read_only=on' psql -X -d fleet-studienbuch-beta \
     -c 'select repeat_due, marked_at, compared_at from deletion_list' \
     -c 'select started_at, data_until, opened_at from restore_start order by started_at desc limit 3'
   ```

3. **Find your case:**

   | What you see                                                  | What it means                                                                                                                                                                                    | Tonight?                                                                                                                                                                           |
   | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | The log says the list "is ahead of this database"             | An older copy of the database came back, and no deploy noticed. **Deleted accounts are back in use.** Or another server wrote this list, if nobody restored: "When the server closes by mistake" | **Yes.** With the go: stop the server (step 2 above), then deploy (step 7). `prepare` repeats the deletions, and beta stays closed until the reopening is approved (steps 8 to 10) |
   | `unknown` above 0, `repeat_due` is `t`                        | The server was opened after a restore without the list. **Deleted accounts are back in use.**                                                                                                    | **Yes,** if the list can be read again. With the go: deploy. Otherwise as soon as it can                                                                                           |
   | `unknown` above 0, `repeat_due` is `f`, nothing about "ahead" | Somebody else put an object into the bucket. No account is affected, and the server never acts on it. If the server was ever opened without the list, treat it as the row above                  | It's an incident: somebody has the storage key. Start [incident-response.md](incident-response.md)                                                                                 |
   | `missing` above 0                                             | Somebody took an entry out of the bucket. No account is back                                                                                                                                     | It's an incident too. Until it is solved, a restore would lack that deletion, and the server would stay closed after it                                                            |

   With both counts above 0, both rows hold.

4. **What not to do:**
   - Don't delete, upload or rename anything in the bucket, and don't change `listed_deletion` or
     `deletion_list`. A number set by hand hides a deletion that is missing.
   - Don't restore a backup before the cause is known.
   - Don't restart or deploy only to end the alert. A deploy helps in the first two cases, and in the
     others it changes nothing.
   - Don't run `restore open`. It has no use while the server runs, unless a deploy closed it by mistake.

After a fix the alert can take two hours to end. A missing entry can't come back, so there it ends when
the entry's 32 days are over. Once the cause is known, silence it in Alertmanager until then.

**`StudienbuchDeletionListStale`** means that the server couldn't write the list for two hours. No
account is back, and deleting works. But if the database is lost now, the deletions since then are lost
with it, so don't restore anything meanwhile. The log says "The list of deletions wasn't written" with
the kind of failure. `S3.Unavailable` is the store at Scaleway: wait for it. If it says that the list "is
ahead of this database", go by the table's first row.

## When the server closes by mistake

The same error without anyone having restored is a false alarm. No deploy goes through then, but the
release that runs keeps serving until something restarts it, and then stays closed. Devices fetch
everything again, and key renewals wait 35 days.

**After a proven false alarm, open beta at once and tell the Geschäftsführer right after** (standing
yes of 31.12.2026). It covers the two commands under "Open it" and nothing else. A real restore, a
planned move, `--without-deletion-list` and every statement that writes to the database need the go at
the time. Once the false alarm is proven, opening again is right: the longer the server stays
closed, the more changes wait on the phones.

**All five checks must come out as described. When one fails, or you can't tell, it is a real restore:**
beta stays closed, and you ask. If it still serves, ask at once whether to stop it (step 2 above).
Opening a server on a backup brings deleted accounts back.

**1. The database is the one that was there.** This only reads. Three lines must say `true`. Fewer than
five lines are unclear.

```sh
ssh srv-2 'sudo -n -u postgres env PGOPTIONS="-c default_transaction_read_only=on" psql -X -At -d fleet-studienbuch-beta' <<'SQL'
with latest as (select * from restore_start order by started_at desc limit 1),
  opened as (select * from restore_start where opened_at is not null order by started_at desc limit 1)
select 'closed: ' || (latest.opened_at is null)
  || E'\nsame table: ' || (split_part(latest.mark, '/', 1) = split_part(opened.mark, '/', 1))
  || E'\nsame server: ' || (split_part(latest.epoch, ':', 2) = split_part(opened.epoch, ':', 2)
       and split_part(latest.epoch, ':', 3) = split_part(opened.epoch, ':', 3))
  || E'\nclosed since: ' || (select to_char(min(started_at) at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI:SS')
       from restore_start where started_at > opened.started_at)
  || E'\nPostgreSQL since: ' || to_char(pg_postmaster_start_time() at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI:SS')
from latest, opened;
SQL
```

- `same table` is `false` after a dump was written back as a whole, and `same server` on another
  PostgreSQL server or after a restore to a point in time.
- `PostgreSQL since` must be before the deploy that check 3 finds. An old copy of the data files can
  only come back while PostgreSQL is stopped, and the next deploy notices it. After a reboot without a
  deploy since, this can't be answered, and you ask.

**2. `prepare` repeated nothing.** All five counts must be 0 in every such line from `closed since` on.
No line is unclear.

```sh
ssh srv-2 "sudo -n journalctl -u fleet-controller --since '9 days ago' -o short-iso" |
  grep -A 12 'studienbuch-beta: prepare.*Repeated the deletions'
```

**3. The last deploy that passed** is the last line with `active` before `closed since`. No line is
unclear, since srv-2 keeps nine days of its log.

```sh
ssh srv-2 "sudo -n journalctl -u fleet-controller --since '9 days ago' -o short-iso" |
  grep -E "studienbuch-beta: (generation .* (deploying|active)|prepare:.*(list of deletions|deletions? since the backup))"
```

- A deploy with a line about deletions just above its `active` doesn't count, since it couldn't read the
  whole list: take the one before it. If none is left, it is unclear.
- Each merge on `main` since that deploy must have a `deploying` line with its commit here. Otherwise the
  whole machine may have gone back. `main` is on Tangled, so it doesn't go back with srv-2:

  ```sh
  git fetch origin && git log -20 --first-parent --format='%h %cd %s' origin/main
  ```

  A merge without a line needs a reason in `calder runs studienbuch --limit 100`: its run failed or
  was cancelled before it reached beta, or it landed together with a later merge that has a line.

**4. Nobody wrote to the database by hand since then.** Lines with `default_transaction_read_only=on`
only read. You must be able to explain every other line since that deploy. A shell, or a `psql` whose
statement you don't see, is unclear. From before the deploy, only what may still be open matters: a
shell, `psql`, `python3` or `bun` that got no command and no file.

```sh
ssh srv-2 "sudo -n journalctl -t sudo --since '9 days ago' -o short-iso" |
  grep -iE 'USER=(postgres|fleet-studienbuch)|pg_restore|psql|createdb|dropdb|restic-studienbuch.* dump|studienbuch-(database-restore|dump-repeat)|USER=root .*COMMAND=[^ ]*/((ba|z|fi|da)?sh|su|env|runuser|systemd-run|nsenter|python3?|bun)( |$)'
```

**5. You know what wrote the list.** A false alarm has a cause: the list's marker is newer than this
database knows, because another server ran with beta's settings and a database of its own. Its log
must show that it ran at every `listMarkedAt` that check 2 prints, in UTC. Open only once it has stopped,
since the next deploy closes beta again while it runs. Stop it only if you started it, and ask
otherwise. If it isn't ours, somebody has beta's keys: [incident-response.md](incident-response.md).

**Open it:**

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta restore open --confirm
calder rerun --force <the last run of main>
```

When it says that the deletions haven't been repeated, stop and ask. When beta serves again, tell the
Geschäftsführer the time and the cause, and the Urbs legal thread in one line.

The console runs the release that deployed last. If that one is from before ADR 0054, as when the
first deploy with it raises the alarm, it has no `restore` command. Then, **with the Geschäftsführer's go
at the time,** this opens the server in its place, as `postgres` on srv-2, and must print `UPDATE 1`:

```sh
psql -X -v ON_ERROR_STOP=1 -d fleet-studienbuch-beta -c "update restore_start set opened_at = now()
  where opened_at is null and epoch like (select id || ':%' from sync_epoch)"
```

## Moving the database to another PostgreSQL server

`prepare` can't tell a planned move from a restore: the server closes, and every device fetches
everything again. If nothing was lost, open it with step 10. The school needs no notice then.

## What doesn't come back

- Commands older than 7 days, and those of a device that never connects again.
- Accounts and sign-ins made after the backup. Those devices ask to sign in again.
- A new Notfallkarte confirmed after the backup. An account without an address and without a passkey has
  no other way to sign in, and confirming the card usually took a new sign-in, which is gone too. The
  card it had at the backup works again, if the student kept it. Otherwise its entries stay on its
  devices only. At most this many accounts are affected, since the count includes those with an address
  or a passkey:

  ```sh
  ssh srv-1 'clickhouse client -q "
    select count() from otel.otel_traces
    where SpanName = '"'KeyCalls.confirmCard'"' and StatusCode != '"'Error'"'
      and ResourceAttributes['"'service.instance.id'"'] = '"'studienbuch-beta'"'
      and Timestamp > toDateTime('"'<backup, such as 2026-12-26 01:30:00>'"', '"'UTC'"')"'
  ```

- Records of deletions made after the backup: the `instructed_deletion` row, and a `school_exit` row
  that the backup didn't have. The school's filed instruction and the filed letter remain the proof.
- A copy on a phone that signed in after the backup, whose account was deleted, and that didn't connect
  before the restore. The server no longer knows its session, so it can't tell the phone to wipe itself.

Only the list of deletions shows an old copy of PostgreSQL's data files, and only `prepare` closes the
server then. A server that the host starts on one before any deploy runs open, and logs that the list "is
ahead of this database". Don't restore that way. If you must, run step 5's statement before step 7.
