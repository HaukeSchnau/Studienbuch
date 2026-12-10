# Signing day

On the day a school signs its AVV and its Schulleitung approves Studienbuch, two steps run in
this order (D114):

1. Wipe what the school's spaces published before, and let the import publish the school again.
2. Record the AVV, which opens access codes and admissions for the school.

Both need Hauke's go on the day. They run on the environment that publishes the school, which for
IGS is beta today. Each command below goes after `ssh srv-2 sudo -n fleet console studienbuch-beta`.
The examples name IGS; another school uses its own id.

## 1. Wipe and republish

The wipe turns every row of the school's School space and course spaces into a tombstone, which
devices apply at their next sync. Accounts, notebooks with their enrollments, memberships, access
codes and the AVV record stay. A student keeps each chosen course that the fresh rows bring back.
Nothing restores the old rows except a backup.

The wipe also starts the import over. Its checkpoint keeps only the list of courses, so each
course keeps its id, and the next nightly run publishes from a fresh snapshot. Only the nightly
run at 05:30 creates offerings, so the school shows no timetable from the wipe until then. Run
the wipe in the evening after the last daytime run at 21:50.

1. See what goes. Without `--confirm` the wipe deletes nothing, prints the rows by table, and exits
   with an error:

   ```sh
   school wipe --school igs-lilienthal
   ```

2. Delete:

   ```sh
   school wipe --school igs-lilienthal --confirm
   ```

   While a run of the import reads, the wipe refuses and deletes nothing. Run it again once that
   run ends, within five minutes.

3. After 05:30, check that the nightly run ended `Published`:

   ```sh
   import status
   ```

## 2. Record the AVV

```sh
access avv record --school igs-lilienthal --signed-on <the signing day, YYYY-MM-DD> --by <your name>
```

From then on the console makes the school's access codes and admits its students.
`access avv show --school igs-lilienthal` prints the record.

The platform's own signing-day steps, such as deleting the import corpus, are on the roadmap
under M5.26.
