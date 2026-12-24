# Signing day

On the day a school signs its AVV and its Schulleitung approves Studienbuch, everything Studienbuch
holds from before the signature is deleted (D111, D112, D114). This runbook is the one list of it.
Each step says what it deletes, how, and which check shows it is gone. Write each check's output
and the date into the signing-day record, which the legal thread keeps.

Every step needs Hauke's go on the day. Agents prepare the pull requests ahead and run a step once
he says go for it. When a check doesn't come back empty, or a copy can't be reached, stop and ask
him (section 7). No step has a fallback that leaves a copy in place.

The examples name IGS on beta. Another school uses its own id and environment.

When a school's contract ends, [school-exit.md](school-exit.md) deletes everything it holds, the
records this runbook keeps among them.

## What exists from before the signature

| What                                                           | Where                                                         | Section |
| -------------------------------------------------------------- | ------------------------------------------------------------- | ------- |
| The school's published spaces                                  | beta's database                                               | 2       |
| The import's Kurswahl data and checkpoint                      | beta, `import_school`                                         | 2       |
| Raw WebUntis reads, with upper-school students' own timetables | beta, `source_version`                                        | 2       |
| The weekly export job                                          | beta's import job                                             | 1       |
| Corpus v1 (D100) and the weekly exports                        | the corpus repository, its mirrors, clones and caches, and CI | 5       |
| The raw capture under the 18.11. key                           | `~/import-captures` on dev-hauke                              | 5       |
| Backups of the corpus and the raw capture                      | restic repositories on B2 and m1's storage box                | 4, 6    |
| Copies on a work machine or in an agent's scratch directory    | any host                                                      | 4, 5    |

Beta's database dumps (`netcup-vps-backup/studienbuch`, from `/var/backup/fleet`) still hold the
deleted rows and reads. They expire on their own schedule, within 35 days as Anlage 1 says, and
nothing here touches them.

These stay, because they hold counts and tags and nothing about a person:

- On beta, `import_run` (reads by kind with the id masked, counts, failure tags, self-check
  measures), `import_export` (archive names, sizes, hashes and counts) and `retention_sweep`
  (counts).
- In the public Studienbuch repository's history, also after 5.1 removes the first two:
  `apps/server/src/import/corpus/pin.json` (archive name,
  commit, hash), the `capture-20261118-1946` entry of
  `apps/server/src/import/evaluation/baseline.json` (the harness's numbers for corpus v1), and
  `apps/server/src/import/synthetic/calibration.json` (numbers only, no count under five).

## 1. Stop the weekly export

Beta exports its source store into the corpus repository every Sunday night (`import-export`),
and `console import export` does it by hand. Both need `CORPUS_PUSH_TOKEN`. Stop the export before
the wipe, so that no export copies the store while it still holds the old reads. Skip this step
only if the school instructs otherwise in writing. Once section 3 records the AVV, the export
refuses with `Export.Signed` whatever the token, so a skipped step can't export after the
signature. Until section 3 only this step stops it, and the token and its Gitea user have no use
left anyway.

1. Merge the pull request that removes `CORPUS_PUSH_TOKEN` from `deploy/platform/fleet.ts`. Beta
   restarts with its deploy.
2. In fleet, delete the secret `projects/studienbuch/beta/corpus-push-token`. On the forge, delete
   the Gitea user the token belongs to, which can write only the corpus repository.

Check that beta's newest registration line says `weeklyExport: false`:

```sh
ssh srv-2 'sudo -n journalctl -u fleet-service@studienbuch-beta --no-pager -o cat | grep "import job.s registration" | tail -1'
```

Then check that no export runs: the `last export` line of
`ssh srv-2 sudo -n fleet console studienbuch-beta import status` doesn't say `running or died`.

## 2. Wipe and republish

Each command in this section and the next goes after
`ssh srv-2 sudo -n fleet console studienbuch-beta`.

The wipe deletes, in one transaction:

- Every row of the school's School space and course spaces. They become tombstones, which devices
  apply at their next sync.
- Every version of the school's WebUntis reads in the import's store (`source_version`). They hold
  the upper school's own student timetables from before the signature.
- The import's checkpoint, except its list of courses. This includes each student's Kurswahl.

Accounts, notebooks with their enrollments, memberships, access codes and the AVV record stay. A
student keeps each chosen course that the fresh rows bring back. Nothing restores the old rows
except a backup.

The wipe also starts the import over. Its checkpoint keeps only the list of courses, so each
course keeps its id, and the next nightly run publishes from a fresh snapshot. Only the nightly
run at 05:30 creates offerings, so the school shows no timetable from the wipe until then. Run
the wipe in the evening after the last daytime run at 21:50.

1. See what goes. Without `--confirm` the wipe deletes nothing, prints the rows by table and the
   stored reads, and exits with an error:

   ```sh
   school wipe --school igs-lilienthal
   ```

2. Delete:

   ```sh
   school wipe --school igs-lilienthal --confirm
   ```

   While a run of the import reads, the wipe refuses and deletes nothing. Run it again once that
   run ends, within five minutes.

3. Check: the same command without `--confirm` now prints `0 rows` and `0 versions of its
   WebUntis reads`.

## 3. Record the AVV

The same evening, after the wipe:

```sh
access avv record --school igs-lilienthal --signed-on <the signing day, YYYY-MM-DD> --by <your name>
```

From then on the console makes the school's access codes and admits its students.
`access avv show --school igs-lilienthal` prints the record.

The next morning, after 05:30, check in `import status` that a nightly run that started after the
wipe ended `Published`. An earlier night's `Published` doesn't count.

## 4. Find every copy

Find every copy before deleting any, so that the deletion and the backup rewrite work from one
list. Write the list into the signing-day record.

### 4.1 On the hosts

On dev-hauke, srv-1, srv-2, the tower (`tower-wake` first), m1 and mbp, search the data volumes as
root, by name and by git remote. Neither search reads a file's content beyond files named
`config`.

```sh
roots="/home /root /srv /tmp /var/tmp /var/lib"                             # Linux
roots="/Users /Library /opt /usr/local /private/etc /private/tmp /private/var/folders /private/var/root"  # macOS
sudo find $roots -name node_modules -prune -o \
  \( -name 'corpus-*.age' -o -name 'capture-2026*' -o -name 'corpus-capture-*' \
     -o -name 'corpus-export-*' -o -name import-corpus -o -name 'studienbuch-import-corpus*' \
     -o -name import-captures -o -path '*/truth/cases.json' \) -print 2>/tmp/corpus-scan.err \
  | grep -v /apps/server/src/import/
sudo find $roots -name node_modules -prune -o -type f -name config \
  -exec grep -lF studienbuch-import-corpus {} + 2>>/tmp/corpus-scan.err
cat /tmp/corpus-scan.err
```

The second search reads every file named `config` and finds a clone under any name, bare ones
included, which may hold the archives only in its git objects. A match of it is a copy only when
`git -C <dir> remote -v` names the corpus repository, where `<dir>` is the directory that holds
that `config`, or the one above `.git`; that directory is the clone. Every match of the first
search is a copy, with one exception: a `<corpus>/truth/cases.json` whose `<corpus>/manifest.json`
has an `id` starting with `synthetic-` belongs to an invented school. The error list must be empty. If it names a path the search
couldn't read, such as one macOS protects from root over ssh, look there by hand, or stop and ask
(section 7).

On 10.12.2026 the searches of dev-hauke, srv-1, srv-2 and the tower found the copies that section 5
names, and nothing else. m1 and mbp weren't searched.

### 4.2 In the backups

List what each restic repository's snapshots hold, with the same names:

```sh
restic-srv-1 find 'studienbuch-import-corpus*' import-corpus import-captures 'corpus-*.age' 'capture-2026*' cases.json
```

Run it with `restic-srv-1`, `restic-srv-2`, `restic-dev-hauke` and `restic-tower` on their hosts,
on the old shared repository (`restic -r s3:https://s3.eu-central-003.backblazeb2.com/netcup-vps-backup`
with a host's restic environment), and on m1's builder repository (`m1-builder-restic` on the
storage box, as `services/apple-builder/backup` reaches it), which may hold a copy m1 no longer
has. mbp's
backups are Hauke's to search. Beta's own repository (`netcup-vps-backup/studienbuch`) is left to
expire, as said above.

On 10.12.2026, from each unit's includes and excludes and `restic ls` on the old shared
repository's last snapshots:

| Repository                                                               | Holds                                                                                                                                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netcup-vps-backup/srv-1`                                                | `/var/lib/gitea/repositories/schnau/studienbuch-import-corpus.git`, `/var/lib/worlds/schnau/mirrors/git.schnau.dev/schnau/studienbuch-import-corpus.git` |
| `netcup-vps-backup/srv-2`                                                | `/var/lib/worlds/schnau/mirrors/git.schnau.dev/schnau/studienbuch-import-corpus.git`, `/var/lib/systemd/coredump`                                        |
| `netcup-vps-backup/dev-hauke`                                            | `/home/haukeschnau/import-captures`                                                                                                                      |
| `netcup-vps-backup`, the old shared repository, written until 26.11.2026 | all of the above                                                                                                                                         |
| `netcup-vps-backup/tower`                                                | nothing: the tower backs up `/home` without `.cache`, and not `/var/lib`                                                                                 |

srv-2's backup also takes `/var/lib/systemd/coredump`. A core dump of a process that read the
corpus, or of beta's server, which holds raw reads in memory, can hold them, so the rewrite
excludes core dumps too, in `netcup-vps-backup/srv-2` and in the old shared repository. 4.2's
`find` doesn't see that by name.

No backup holds a decrypted cache. Every host excludes `/home/*/**/.cache`, srv-2 also
`/var/lib/calder/home/*/.cache`, and m1 `/Users/*/.cache`. The old shared repository's last
snapshots of dev-hauke, the tower and srv-2 held no `.cache/studienbuch`.

## 5. Delete the corpus

Corpus v1 (D100, the capture of 18.11.2026) and every weekly export are age-encrypted archives in
the private repository `schnau/studienbuch-import-corpus` on git.schnau.dev. Deleting files from
it isn't enough, because its history, every clone and the forge's backups keep them. So the
repository goes, with every copy section 4 found. CI goes first, so that main's pipeline doesn't
fail on a missing corpus. The forge goes next, so that nothing fetches the repository again.

Across all its refs and history, the repository only ever held `.age` archives and three kinds of
plaintext, which go with it (checked 10.12.2026):

- `README.md` (three versions): request count, dates and recipients.
- A `.sha256` file beside each archive.
- `corpus-export-*.counts.json`: the window, the archive's size and hash, the days covered, and
  counts of reads, versions, kept words and kept phrases.
- Commit messages with the same counts.

### 5.1 CI

1. Merge the Studienbuch pull request that retires the pinned corpus: the `import-eval` task and
   its gate in `.calder/ci.ts`, `apps/server/src/import/corpus/pin.json` with the code that reads it
   (`Pin.ts`, `corpus:fetch --pinned`, `import:eval --corpus pinned`), and the
   `capture-20261118-1946` entry of `baseline.json`. What fetching any other corpus needs stays,
   and so does the synthetic gate (D112).
2. Merge the fleet pull request that removes Calder's corpus secrets from `hosts/srv-2/calder.nix`:
   `import-corpus-deploy-key` and `import-corpus-age-identity` with their SOPS entries
   (`ci/studienbuch/import-corpus-deploy-key`, `ci/studienbuch/import-corpus-age-identity`), and
   `import-corpus-key`, which reads the corpus key from its host file (5.6). Studienbuch's CI has
   used no `import-corpus-age-identity` since #222.
3. Once the runs that started before step 1 merged have ended (`calder runs studienbuch`), delete
   CI's decrypted caches. Since #222, `import-eval` decrypts into a temporary cache it deletes when
   the step ends, so only a run from before #222, or one that was killed, leaves one behind.
   Calder's homes are closed to other users, so the pattern has to expand as root:

   ```sh
   ssh srv-2 'sudo -n sh -c "rm -rf /var/lib/calder/home/*/.cache/studienbuch/import-corpus"'
   ```

Check: `ssh srv-2 'sudo -n find /var/lib/calder -path "*import-corpus*"'` prints nothing, and
Calder's next run on main has no `import-eval` step. Check again a day later: a run that started
before step 1 merged can still fetch the corpus, and a cache it left gets deleted the same way.

### 5.2 The forge

```sh
tea api -X DELETE repos/schnau/studienbuch-import-corpus
```

Gitea deletes the repository, its branch `chore/agents-admin-recipients`, pull request #1 and its
deploy key. Pull request #1's description holds archive names and hash prefixes. The repository has
no comments, reviews, issues, releases or wiki pages (checked 10.12.2026), so srv-1's backups of
Gitea's database hold no corpus content. Check:

```sh
tea api repos/schnau/studienbuch-import-corpus   # answers 404
ssh srv-1 'sudo -n find /var/lib/gitea -path "*studienbuch-import-corpus*"'   # prints nothing
```

srv-1's GitHub mirror lists the repository in `excludeRepositories`, so GitHub never got it, and
srv-1's `/var/lib/git-mirrors` holds no copy (checked 10.12.2026).

### 5.3 T3's mirrors

T3's librarian keeps a bare mirror of every forge repository on each Linux T3 host, with worktree
directories under `~/.t3`. srv-2 also keeps a code-search shard of it, which holds the text of
`README.md`, the `.sha256` files and the counts files, and no archive (34 KB, checked 10.12.2026).
Every host excludes `/var/lib/worlds/*/index` from its backup, and the old shared repository's
last snapshot of srv-2 held no shard of the corpus repository. Once the forge repository is gone,
delete all of them on dev-hauke, srv-1, srv-2 and the tower:

```sh
sudo -n sh -c 'rm -rf /var/lib/worlds/schnau/mirrors/git.schnau.dev/schnau/studienbuch-import-corpus.git /var/lib/worlds/schnau/index/git.schnau.dev%2Fschnau%2Fstudienbuch-import-corpus_*.zoekt'
find ~/.t3 -type d -name studienbuch-import-corpus -prune -exec rm -rf {} +
```

Check, on each host and again a day later, after the librarian has synced:
`sudo -n find /var/lib/worlds /home -path '*studienbuch-import-corpus*'` prints nothing.

### 5.4 Decrypted caches

`vp run corpus:fetch` decrypts into `~/.cache/studienbuch/import-corpus/`, or under
`$XDG_CACHE_HOME` when it is set: one directory per archive, named by its SHA-256, and
`repository-*`, a clone of the corpus repository. On 10.12.2026 dev-hauke held four corpora and a
clone, and the tower one corpus. CI's are in 5.1.

```sh
rm -rf ~/.cache/studienbuch/import-corpus
```

Run it on dev-hauke, on the tower, and wherever 4.1 found one. Delete any other copy 4.1 found
the same way. Check: `ls ~/.cache/studienbuch` lists no `import-corpus`.

### 5.5 The raw capture

`~/import-captures` on dev-hauke holds:

- the raw capture with pupils' real names, `raw/capture-20261118-1946.tar.zst.age`, encrypted to
  the 18.11. key alone (section 7);
- corpus v1's first archive;
- `corpus/corpus-capture-20261118-1946.report.md`, which is corpus content in plaintext: one class,
  one teacher and one student week as tokens, and every word and phrase the pseudonymizer kept;
- logs and `eval-*` files with archive names, counts, the request plan and the harness's numbers.

D100 set the raw capture's deletion for 18.02.2027, through the T3 scheduled task
`delete-raw-capture-2027-02-18`. Whichever comes first, signing day or that task, deletes the
directory and then rewrites dev-hauke's backups as in section 6: `netcup-vps-backup/dev-hauke`,
and the old shared repository if it still exists, each with
`--exclude /home/haukeschnau/import-captures`.

```sh
rm -rf ~/import-captures
```

Check: `ls ~/import-captures` fails. If signing day comes first, cancel the scheduled task once
section 6 has rewritten those two repositories.

### 5.6 Destroy the corpus key

schnau/fleet#285 placed the key on its hosts, schnau/studienbuch-import-corpus#2 encrypted corpus v1
again to it (5bbc77f, 10.12.2026), and Studienbuch #222 seals every archive to it alone (on main and
beta since 11.12.2026). Fleet's `services/studienbuch-corpus-key/README.md` has the same steps.

Every corpus archive sealed from 10.12.2026 on opens with the corpus key alone: corpus v1 at the
pin, and every weekly export and capture beta seals from 11.12.2026 on. Its recipient is
`age10fg3cfluzcgq625myfz4jxdj22lue3y89v063fsfll547h4m4sxsrtm334`. The key is in no SOPS file and no
git repository. It lives only in `/etc/studienbuch-corpus/age-key.txt` on srv-2, dev-hauke and the
tower, which no backup takes.

1. Stop what decrypts, since a running process holds a copy of the key. 5.1 retires `import-eval`
   and `pin.json` and waits for the runs that started before. Let no `corpus:fetch` run on
   dev-hauke or the tower.
2. On srv-2, dev-hauke and the tower in turn (`tower-wake` first):
   - pause core-dump intake;
   - overwrite the key and any staged copy, and leave the file empty (Calder loads it when it
     starts);
   - on srv-2, restart Calder, which drops its in-memory copy of the credential;
   - delete every core dump, since one can hold a crashed reader's memory, check that none is
     left, then resume intake.

   ```sh
   sudo systemctl stop systemd-coredump.socket
   # A dump in flight has a queued job or a running worker; wait for both to clear.
   while { systemctl list-jobs --no-legend 'systemd-coredump@*'; systemctl list-units --no-legend --state=active,activating,deactivating 'systemd-coredump@*'; } | grep -q .; do sleep 1; done
   sudo sh -c 'cd /etc/studienbuch-corpus && shred -n 3 -z age-key.txt* && truncate -s 0 age-key.txt && rm -f age-key.txt.*'
   sudo systemctl restart calder   # srv-2 only
   sudo find /var/lib/systemd/coredump -mindepth 1 -delete
   sudo ls -A /var/lib/systemd/coredump   # must print nothing
   sudo systemctl start systemd-coredump.socket
   ```

3. The decrypted corpora are the caches of 5.1 and 5.4.
4. In fleet, remove `services/studienbuch-corpus-key`, its hosts and Calder's `import-corpus-key`
   in one pull request. It can be 5.1's fleet pull request. Its deploy leaves the empty file and
   its directory behind, so then remove them on each of the three hosts:
   `sudo rm -rf /etc/studienbuch-corpus`.

Check: after step 2, `sudo wc -c /etc/studienbuch-corpus/age-key.txt` prints 0 on each host. After
step 4, `sudo ls /etc/studienbuch-corpus` fails on each host. Record the date.

This removes every live copy of the key. It doesn't erase disk blocks: srv-2's Btrfs copies on
write, so old blocks can hold the key until they're reused. They're readable only with the disk.
Core dumps from before step 2 may still be in srv-2's backups (section 6).

### 5.7 Check

Run 4.1's searches again on every host. They find no copy.

## 6. Rewrite the backups

Deleting files leaves them in restic's snapshots, and a backup that ran between section 4 and the
deletion may have taken a copy too. So once section 5 is done and the next night's backups have
run, run 4.2's `find` again on every repository. Every match is a copy by 4.1's rule, with one
more exception: a `cases.json` that isn't at `<corpus>/truth/cases.json` isn't one. For a
`truth/cases.json`, read its corpus's `manifest.json` from the same snapshot with `restic dump`.
Rewrite each repository that holds a copy, or whose host's backup includes a path 4.1 found:

1. Rewrite its snapshots without those paths. For a clone, exclude its directory, not its
   `config`. For a decrypted corpus, exclude the corpus directory. In `netcup-vps-backup/srv-2`
   and the old shared repository, also exclude `/var/lib/systemd/coredump` (4.2), whatever the
   `find` shows. For srv-1:

   ```sh
   restic-srv-1 rewrite --forget \
     --exclude /var/lib/gitea/repositories/schnau/studienbuch-import-corpus.git \
     --exclude /var/lib/worlds/schnau/mirrors/git.schnau.dev/schnau/studienbuch-import-corpus.git
   ```

2. Prune with `prune --max-unused 0`, in slices with `--max-repack-size` when the repository is
   large, because B2 caps a day's downloads. Repeat until `prune --dry-run --max-unused 0` would
   neither repack nor delete anything. Until then, packs still hold the data.
3. Run 4.2's `find` again. It finds no copy in any snapshot. In `netcup-vps-backup/srv-2` and the
   old shared repository, `find coredump` also lists no `/var/lib/systemd/coredump`.
4. B2 keeps a deleted file as a hidden version until the bucket's lifecycle rule deletes it,
   usually within two days. After that, list the repository's delete markers from before the
   prune's end. Right after the prune the list is long, so an empty list later means something:

   ```sh
   sudo -n sh -c 'set -a; . /run/secrets/restic/srv-1/env; set +a; nix run nixpkgs#awscli2 -- s3api list-object-versions --endpoint-url https://s3.eu-central-003.backblazeb2.com --bucket netcup-vps-backup --prefix srv-1/data/ --query "DeleteMarkers[?LastModified<=\`<the prune end, ISO 8601>\`].Key"'
   ```

   The prefix is `<host>/data/` for a host's repository and `data/` for the old shared one. m1's
   builder repository is on a storage box over sftp, where the prune deletes files at once.

Rewrite and prune lock a repository exclusively, and the host's backup waits for them. Run them in
the daytime, outside the backup window from 00:00 to 02:00. Deleting the old shared repository
instead of rewriting it also works. That is planned for January 2027 with Hauke's go.

## 7. If a copy can't be deleted: stop and ask

If a check in sections 4 to 6 doesn't come back empty, or a copy can't be reached, such as a
backup that can't be rewritten, stop and ask Hauke. Write down the copy, where it is, and which
keys open it. He decides between destroying those keys and accepting the copy as a residual risk
until it expires. This runbook has no default for that choice.

Encrypting again doesn't rewrite history, and studienbuch-import-corpus#2 encrypts only corpus v1
again: the exports of 28.11., 30.11. and 7.12. keep their recipients. These versions stay in the corpus repository's history
and in the forge's backups, readable with the keys named, until route (c) deletes them. Rotating
those keys (M5.26) is the fallback for any copy route (c) can't reach. From their age headers and
the code's history (10.12.2026):

| Corpus repository version                | Archives                                    | Opens with                                                                            |
| ---------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------- |
| bdb90a9, 18.11.2026 22:02                | corpus v1                                   | Hauke's user SSH key (`age18q0vl05…`)                                                 |
| 8eeff9f, 18.11.2026 23:07                | corpus v1                                   | Hauke's user SSH key, CI's old identity (`age1d46554…`)                               |
| d3034d7, 28.11.2026; c66392a, 30.11.2026 | the exports of 28.11. and 30.11.            | Hauke's user SSH key, CI's old identity                                               |
| d4e9177, 2.12.2026                       | corpus v1, the exports of 28.11. and 30.11. | the agents' key (`age1f54r04…`), Hauke's admin key (`age1mw4drj…`), CI's old identity |
| ac8d808, 7.12.2026                       | the export of 7.12.                         | the agents' key, Hauke's admin key, CI's old identity                                 |
| 5bbc77f, 10.12.2026 (#2)                 | corpus v1                                   | the corpus key (5.6)                                                                  |
| from 11.12.2026 (Studienbuch #222)       | every archive sealed from then on           | the corpus key                                                                        |

Outside the repository, the raw capture and the copy of corpus v1's first archive in
`~/import-captures` (5.5) open with Hauke's user SSH key alone.

Where each private key lives:

- `age18q0vl05…` is `ssh-to-age` of the user SSH key `~/.ssh/id_ed25519`. That key is on every
  fleet host (checked on dev-hauke and srv-2), in fleet's `secrets.yaml` (`users/haukeschnau/ssh/id_ed25519`) and its host copies,
  and in the hosts' backups of `/home`.
- The agents' key: `~/.config/sops/age/keys.txt` on every fleet host, fleet's `secrets.yaml`
  (`agents/age-key`) and every host copy, and the hosts' backups of `/home`.
- Hauke's admin key: his MacBook.
- CI's old identity: Calder's secret `import-corpus-age-identity` on srv-2, and fleet's
  `secrets.yaml` and `secrets/hosts/srv-2/secrets.json` (`ci/studienbuch/import-corpus-age-identity`).
  Fleet's SOPS history keeps it, so every host key, the agents' key and the admin key can recover
  it.

Fleet's SOPS files keep each of these keys encrypted to the admin key, the agents' key and each
host's SSH host key, and before 2.12.2026 also to `age18q0vl05…`. So do their git history and
every copy of it: clones, T3's mirrors and srv-1's backups. A key held there is destroyed only
together with every key that opens a copy of it: the user SSH key, the agents' and admin keys,
CI's old identity, and the SSH host key of every host whose copy carries one of them. Rotating the
agents' and admin keys is part of M5.26, which takes agents off keys that open school data.
