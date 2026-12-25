# Restoring a backup of beta's database

Each step that writes needs the Geschäftsführer's go at the time (AGENTS.md, "The four ways to hurt
yourself", rule 4), `restore open --confirm` included. Devices keep working offline the whole time, and send what the server lost once it is back.

`prepare` notices the restore by itself, tells every device, and keeps the server closed until you
open it ([ADR 0054](../adr/0054-prepare-notices-a-restore-and-the-server-stays-closed-until-an-operator-opens-it.md)). It can do that only if
the server is stopped first and the whole database comes back, never single tables.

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

2. **Stop the server.** This also keeps the last heartbeat in the restored database the backup's own.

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

6. **Swap the two databases** in one transaction:

   ```sh
   psql -X -v ON_ERROR_STOP=1 --single-transaction -d postgres \
     -c 'alter database "fleet-studienbuch-beta" rename to "before-restore-studienbuch-beta"' \
     -c 'alter database "restored-studienbuch-beta" rename to "fleet-studienbuch-beta"'
   ```

   If something is still connected, both keep their names. Find out what it is. If a deploy started
   the server again, stop it (step 2).

7. **Deploy, which fails on purpose:** `calder rerun --force <the last run of main>`. `prepare`
   notices the restore and stops the deploy, so beta stays closed, also when a push to `main` slips
   through. The deploy's error says "The database was restored from a backup, so the server stays
   closed on purpose". Calder repeats the failed deploy by itself and `CalderStepFailing` fires:
   neither is a fault, and each run finds the same restore again and changes nothing.

   ```sh
   ssh srv-2 sudo -n fleet console studienbuch-beta restore open
   ```

   opens nothing and prints when the backup was made, whether changes are lost for good, and how
   many accounts each school has. If it says that the server isn't closed, `prepare` didn't notice
   the restore, and the server is running: stop it again (step 2), run step 5's statement on
   `fleet-studienbuch-beta`, and deploy again.

8. **Get the reopening and the notice to the school approved together** by the Geschäftsführer, with
   the numbers of step 7. The notice goes out by email, with a call. If the Geschäftsführer can't be
   reached, beta stays closed. Devices keep working offline.

9. **Repeat what the restore took back,** as far as the console can while the server is closed:
   removed devices and locked accounts ([incident-response.md](incident-response.md), "Before
   reopening after a restore"), then deletions in the order of "Deletions after a restore" there:
   ended schools first, with their original days, then the accounts, those students deleted
   themselves and those a school instructed. If the import was paused in step 1,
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
    longer may.

## When the server doesn't start

The last lines of the deploy's error or of `fleet logs studienbuch-beta` name one of two reasons:

- "the server stays closed on purpose": it waits for step 10.
- "`prepare` hasn't noticed yet": the database came back and `prepare` hasn't run since, as when
  someone started the unit by hand. Go on with step 7.

## When the server closes by mistake

The same error without anyone having restored is a false alarm. No deploy goes through then, but the
release that runs keeps serving until something restarts it. Devices fetch everything again, and key
renewals wait 35 days. With the Geschäftsführer's go, open it and deploy again:

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta restore open --confirm
calder rerun --force <the last run of main>
```

The console runs the release that deployed last. If that one is from before ADR 0054, as when the
first deploy with it raises the alarm, it has no `restore` command. Then, as `postgres` on srv-2,
this opens the server in its place, and must print `UPDATE 1`:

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

An old copy of PostgreSQL's data files is the one restore `prepare` can't notice. Don't restore that
way. If you must, run step 5's statement before step 7.
