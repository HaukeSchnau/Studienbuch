# A school's exit

When a school's contract ends, Urbs hands back what is the school's, deletes everything it holds
for the school, and confirms the deletion in Textform (the AVV's Ziffer 5 and 9). An exit has
three days: the instruction day, the window, and the deletion day. The design is
[school-exit.html](https://files.schnau.dev/html/studienbuch-roadmap/design/school-exit.html)
(Tailnet).

Every step needs Hauke's go at the time, as every write on beta does. Agents prepare the pull
requests ahead and run a step once he says go for it.

The examples name IGS on beta. Each console command goes after
`ssh srv-2 sudo -n fleet console studienbuch-beta`.

## 1. The instruction day

The school ends its contract and confirms its choice in Textform. It chooses per category, as
Ziffer 9 lists them: its school data handed back or not, and accounts and encrypted entries
deleted. Note the day of its Textform.

1. Record the exit:

   ```sh
   school exit record --school igs-lilienthal --choice return --instructed-on 2027-06-15 \
     --ends-on 2027-07-31 --by <your name>
   ```

   - `--choice return` hands the school data back before the deletion; `--choice delete` only
     deletes. A school that never signed an AVV has nothing to get back: use `delete`.
   - `--ends-on` is the deletion day: the contract's end, at least 30 days after the instruction.
     Only the school can ask for an earlier day, in Textform. Then add `--earlier`.
   - It refuses the demo school, and an exit whose deletion has started.

2. Check: `school exit show --school igs-lilienthal` prints the record.

From the commit on:

- The school's codes are refused as a revoked code is, also in a sign-up under way. A student sees
  the sentence for a refused code, on the welcome screen or in the sign-up, and neither names the
  school exit. One that confirms its address afterwards gets an account at no school, which the
  deletion removes. `access admit` refuses the school.
- Every device of its students learns the day at its next sync.
- Everything else keeps working, the import included.

Ask the school to tell its students, since that is its channel. It can forward this text: "Am
<Tag> endet Studienbuch an unserer Schule. Sichert eure Einträge vorher in der App: Profil,
Einträge sichern."

Running `record` again before the deletion moves the day or changes the choice.
`school exit cancel --school igs-lilienthal --by <your name>` takes the exit back: the codes work
again, the students who confirmed their address during the exit on the device that redeemed their
code are admitted with a use of it, if the code still has one, and the devices drop the day.

## 2. The window

At least 30 days. Each student can save their entries as a PDF on their own device. Nothing runs
on the server.

Before the deletion day, prepare the two pull requests of section 3, step 1.

## 3. The deletion day

### Step 1: stop the import

The delete command pauses the import itself, and the import refuses a school whose deletion has
started. Removing the credentials makes the stop independent of the database, so a restore can't
start the import again.

1. In this repository, set beta's `webuntis` to `Option.none()` in `deploy/environments.ts`, merge
   the pull request, and wait for beta's deploy. Beta then has no `WEBUNTIS_*` variables and no
   `CORPUS_PUSH_TOKEN`. Check that beta's newest registration line says
   `registration: 'NoCredentials'` and `weeklyExport: false`. A line that still says `Registered`
   means beta still has the credentials:

   ```sh
   ssh srv-2 'sudo -n journalctl -u fleet-service@studienbuch-beta --no-pager -o cat | grep "import job.s registration" | tail -1'
   ```

2. In fleet, delete `projects/studienbuch/beta/webuntis-username` and `webuntis-password` from
   SOPS, and `corpus-push-token` if it is still there. Run `just sync-secrets` and merge the fleet
   pull request.
3. Ask the school to change the password of its WebUntis account, or to close it.

### Step 2: the export, if the school chose return

Only Hauke runs it, on his own machine, because the archive holds teacher names. It never lands
on a host:

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta school exit export --school igs-lilienthal > export.zip
```

Keep `export.zip` in a folder that no backup takes. `school exit show` names the archive's
SHA-256; check it with `sha256sum export.zip`.

1. Re-pack it as an AES-256 ZIP with 7-Zip. `-p` without a value asks for the password:

   ```sh
   nix run nixpkgs#p7zip -- a -tzip -mem=AES256 -p igs-lilienthal-studienbuch.zip export.zip
   ```

   Make a new password of at least 20 random characters for it.

2. Send the ZIP the way the school asks: by mail, or to an upload link it gives.
3. Give the password by phone to a person the AVV names as entitled to instruct (Ziffer 4), never
   in the same channel as the ZIP.
4. Delete both files once the school confirms receipt.

The deletion refuses a school that chose return until an export exists.

### Step 2b: the account data, only if the school asks for it

`/datenformate` promises it: if the school asks for its account data too, Urbs hands it over once,
separately. Run this only on the school's request in Textform, and only before step 3, since the
export refuses a school whose deletion has started. Only Hauke runs it, on his own machine, as in
step 2:

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta school exit export-accounts \
  --school igs-lilienthal --by <your name> > accounts.zip
```

- **What it holds:**
  - every account with access to the school, with its id, its creation time, its admission time
    and its notebook;
  - the notebooks and their Kurswahlen as JSON Lines;
  - every encrypted entry of those notebooks unchanged, which nobody can read, the school
    included.
- **What it never holds:** keys, key wrappers and seals, key boxes, passwords, passkeys, cards,
  sessions, the lock state, or anything of the accounts' other schools.
- **Addresses** go in only on the school's written instruction that names them, because the
  privacy notice says the school learns no mapping between code and account or address unless it
  asks for this data at the end of the contract. File the instruction with the legal thread's
  records, then add `--with-emails --instruction <reference>`. The reference names the letter,
  such as its date and file number, never an address: it lands in srv-2's journal through sudo,
  and the exit records it. An account without an address gets `"address": null`.
- **Once:** each run is recorded with its time, operator, SHA-256 and instruction, and a second
  run refuses. Only if the school lost the file, run it again with `--again`, which is recorded
  too. The record outlives a cancelled exit and the deletion until 1 January of the seventh year
  after its run, so a school that stays and leaves later still needs `--again` until then. `school exit show` and the deletion's dry run list every run.
- **Tell the pupils first:** the archive's README tells the school to inform its pupils before it
  uses the data, and the legal thread's pack says the same.

Check `sha256sum accounts.zip` against the run in `school exit show`. Then encrypt and hand it over
as in step 2: its own 7-Zip password, the ZIP the way the school asks, the password by phone, and
both files deleted once the school confirms receipt.

### Step 3: delete

1. See what goes. Without `--confirm` the command deletes nothing, prints the school's name and
   the counts, and exits with an error:

   ```sh
   school exit delete --school igs-lilienthal --by <your name>
   ```

2. Delete:

   ```sh
   school exit delete --school igs-lilienthal --by <your name> --confirm
   ```

   It refuses before the deletion day, and when the school chose return and no export exists.
   Then it runs these steps, each of which a second run finishes:

   1. It records that the deletion started, with the counts. From then on the exit can't change
      or be cancelled, and the import's lease and export refuse the school.
   2. It pauses the import with `--by exit`, and waits up to five minutes for a run that still
      reads.
   3. Each account, one at a time:
      - An account at no other school is deleted as "Konto löschen" deletes it. Its devices that
        are still signed in at the deletion, or that an operator signed out for that account in the 90
        days before, learn it when they next connect within 13 months. They first offer the entries as
        a PDF and wipe themselves after "Weiter". Devices that can't save them wipe themselves at once.
      - An account kept at another school loses its access, its memberships and its notebook at
        this school, and its uses of this school's codes no longer name it. Its devices drop them
        at their next sync, those online at once. Its command log keeps no readable arguments for
        this school, such as a Kurswahl, only ids, sizes and hashes. A school's instruction for one
        account deletes the same part (`accounts delete`, incident-response.md).
      - An account at no school that one of this school's codes made or signed up is deleted as
        "Konto löschen" deletes it. That is a sign-up under way when the exit was recorded,
        whether its address was confirmed after it or not, and one whose admission failed. It was
        made for this school only, and the Löschbestätigung counts it among the accounts without
        another school.
   4. In one transaction, everything else that names the school: the codes with their
      reservations, the AVV record, the import's tables and raw reads, the course spaces, the
      notebooks and the School space. Then it checks that no table and no space names the school
      any more and that no account its codes made is left at no school, and records the deletion.

   If it stops partway, from a crash, a lost connection or an error, run it again. Don't roll beta
   back between recording an exit and the end of its deletion: the release before drops the sign-up
   that ties a student who confirms meanwhile to the school, neither deletes the accounts that only
   signed up nor checks for them, and the letter would count accounts that survived. If it fails
   twice in a row with "rows still named" the school, the deletion misses those rows. Stop and ask
   Hauke: it needs a code change.

3. Before you create the letter, look into the incident folders on srv-2 and on srv-1, which holds a
   second copy of some (`ssh srv-2 sudo -n ls -R /root/incidents/`, and the same on srv-1; neither
   has the folder before the first incident). If a folder holds data of this school, such as a
   log extract with ids of its accounts, tell the Urbs legal thread first. The letter says that
   such extracts stay until the incident closes.
4. Check: `school exit show --school igs-lilienthal` now prints the Löschbestätigung on standard
   output and the record, with who deleted it and when, on standard error. `school exit show
   --school igs-lilienthal > letter.txt` keeps only the letter. `school exit delete` without
   `--confirm` now says when the school was deleted.

### Step 4: the Löschbestätigung

`school exit show` prints the Urbs legal thread's letter of 12.12.2026, with the school's name,
every date, every count and, after an export, the archive's line filled in. Change none of its
words. Fill in what the database doesn't hold:

- `<Anschrift der Schule>`: the school's postal address.
- `<Ort>, den <Datum des Schreibens>`: where and when you send it, such as `Hamburg, den
  14.12.2026`.
- `<Name der Schule>`, only if it shows. The letter takes the name from the school's published
  School row when the deletion starts, so it shows for a deletion that started before this
  release, and for a school without a School row at that moment, such as one wiped and not yet
  published again. Take it from the AVV.

Send it to the school in Textform, by mail to the contact Anlage 3 names. File a copy with the
whole output of step 3's check, the record included, in the legal thread's records. Both stay six
years from the end of the year of the deletion.

A school that never signed an AVV gets no letter: `show` says so, because the letter confirms a
deletion under the AVV's Ziffer 9. Ask the legal thread what to send it.

The school's `school_exit` row stays as the record: the school's name, the dates, the choice, the
operators, the archive's hash and the counts, and no data about any student. So do the rows of
`account_handover` for each account-data run of step 2b, and the rows of `instructed_deletion` for
each account whose part the school had deleted on its instruction before. The hourly `retention`
job deletes the `school_exit` row on 1 January of the seventh year after the deletion, and each
other row on 1 January of the seventh year after its run or deletion, by Germany's calendar. A run
can't follow the deletion's start, so none outlives the letter's date. The letter names the
records of deletions on instruction only when the school has any.

## After the deletion day

Copies outside the database run out on fixed clocks, which the Löschbestätigung lists:

- Traces within 8 days (ClickHouse drops a day up to 4 hours late), logs within 10. Both hold ids,
  tags and counts. Only log extracts that a security incident needs stay longer, in
  `/root/incidents/`, until [the incident closes](incident-response.md#closing-an-incident).
- Command-log entries of accounts kept at another school, without readable arguments, 90 days
  after the server processed them.
- Backups within 35 days.
- Encrypted photos at Scaleway within 35 days: the daily cleanup deletes them after 32 (`Blobs.keptDays`).
- The list of deletions, within 35 days: the school's id with its AVV's day, and the random id of each
  account ([ADR 0059](../adr/0059-a-deletion-survives-a-restore.md)). The letter names it once the list has been written.
  **No school ends before beta's list runs:** without its keys the entries would wait in the database,
  and the letter says that no table names the school.
- Hashes of the ended sessions' tokens, with the reason and the time and no id of an account or the
  school, within 13 months, so that a device that comes back learns why (ADR 0031).
- The mail provider's logs of earlier account mails, on its own retention (M5.20).
- Copies on students' devices: devices still signed in at the deletion, or signed out by an operator
  for that account in the 90 days before, remove them when they next connect within 13 months and the
  student has seen the last step. A public computer, a removed device and a device that never opened
  the notebook skip that step. The rest are not in Urbs's possession.

**Roll beta back no further than this release for 90 days after a deletion.** An older release
logs a kept student's queued Kurswahl for the school, which the server refuses, with its readable
arguments, and the Löschbestätigung says no entry keeps them.

**A restore within 35 days brings the school back, and the letter promises to delete it again**
("Spielen wir bis dahin eine Sicherung zurück, löschen wir diese Daten erneut."). `prepare` does that
before the server opens, also for a deletion that the backup caught halfway
([ADR 0059](../adr/0059-a-deletion-survives-a-restore.md)). It takes the exit's record from the backup and makes none up: if the
backup is from before the instruction, the filed letter is the only proof. If the AVV has another day
in the backup, `prepare` stops and names the school ([restore.md](restore.md#when-deletions-werent-repeated)).

Only when the list of deletions can't be read, do it by hand, for each school deleted in the 35 days
before the restore, before you reopen and before the next backup runs:

```sh
school exit record --school igs-lilienthal --choice delete --instructed-on <the day> \
  --ends-on <the day> --by <your name>
school exit delete --school igs-lilienthal --by <your name> --confirm
```

Use the original days, with `--earlier` if the original record had it. A dump from before the
instruction day holds no exit at all, and a dump from the window holds the old one, which
`record` replaces. `--choice delete` stands for an export the school already has.

Either way: if a nightly backup ran after the restore and before the deletion was repeated, it holds
the school past the backup date the first letter named. Then send the school the new letter `show`
prints, and file it beside the first. Take its counts from the first letter if they differ, since the
backup may have held less. If the backup was from before the exit's record, `show` prints none: then
ask the Urbs legal thread for the new letter.
