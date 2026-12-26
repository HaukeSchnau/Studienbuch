# A deletion survives a restore

Status: accepted 2026-12-25

A student deletes their account. Days later we restore a backup from before that, and the account is back. Nobody sees it, and it would stay for up to 13 months. An entry that comes back is encrypted and its owner sees it, so that is accepted. An account, an email address and an ended school are not: the EDPB's report on erasure of February 2026 asks for procedures "to keep track of erasure requests and comply with them on restored systems, as much as possible", and the Löschbestätigung promises it to a school.

So every such deletion notes an entry outside the database, and after a restore `prepare` repeats the ones the backup is too old to hold, before any device may connect.

**An entry has a random number, and the number decides, not the time.** The deletion's own transaction writes number and entry into `listed_deletion`. A job copies the entry out within a minute, and the database then keeps the number and the time. So a backup holds a number exactly when it holds the deletion. By time this fails: in a trial, a deletion stamped 1.5 seconds before a backup committed after it, and the backup still held the account.

**An entry says what happened then.** That is the whole account, its part at one school, its address, or a school with the day of its AVV. The repeat doesn't decide again, because the restored database may name other schools than the account had. For the same reason a school's end notes each of its accounts too: one that joined the school after the backup isn't among its members there. A deletion by a rule, such as after 13 months away, notes nothing, since its rule applies again.

**An account goes only by its own entry.** The repeat of a school takes the school away, and from each account that is still there its part at that school. It never deletes the account, even when the backup names no other school. Reviews found four ways in which it otherwise would have deleted an account that another school had kept: its entry had failed, was gone, had not been written yet, or the account was still signing up when the backup was made. Now each of them leaves an account without a school at worst, with the one exception below.

**A school's deletion takes many transactions.** It notes its entry last. When a backup caught it halfway and the database was lost before the end, there is no such entry, but the backup knows that it had started. `prepare` then finishes it as the operator's next run would, once everything else is certain. This is the one place where a repeat still decides about accounts: one that joined another school in the minutes between the backup and the loss would go with the school. A school is deleted again only while its AVV has the listed day. Otherwise everything else is repeated, and `prepare` stops and names the school.

**The list has to prove that it is whole.** A marker beside the entries names them all, each with its time. After a restore the server stays closed while the marker is missing, unreadable or older than one the database had written, while an entry it or the database names is missing, or when the backup is older than the 32 days an entry lives. An entry whose time is over has only expired. The marker's time is committed to the database before the marker is written, so a marker ahead of the database shows a restore as well. It is the only sign of an old copy of the data files ([ADR 0054](0054-prepare-notices-a-restore-and-the-server-stays-closed-until-an-operator-opens-it.md)), so a server that runs on one leaves that marker alone until `prepare` has seen it.

**Who can write there can make the server delete accounts.** So the list has a storage key and a bucket of its own, and each object is sealed with a key only the server has, under its own name. Whoever runs the bucket can take objects away, which the marker shows, but can't write or move one. Their names are random numbers. Someone could still keep an old entry and put it back later, so an unknown entry past the 34 days for which the database keeps a number is never repeated, and it keeps the server closed. On an ordinary start an unknown entry raises an alarm and deletes nothing.

**An operator can open the server without the list** with `restore open --without-deletion-list`, for this one restore. The repeat stays due, so the first deploy that can read the list repeats it then. It leaves alone what came after the entry, such as a new address or a school joined again, but an account deleted then takes everything with it that was entered since.

An address stays when it is what leads back to the account: nothing else signs in, or the Notfallkarte opens the notebook but signs in nowhere. The backup may be older than the passkey or card that took its place, and removing the address again would lock the student out for good. The app also refuses to remove an address while nothing besides the devices opens the notebook ([ADR 0055](0055-a-notfallkarte-counts-once-the-student-confirms-it.md)). The repeat doesn't, because an address opens no notebook, so keeping it would undo the removal and help nobody.

What it costs:

- A deletion is lost only if the database dies before the job copied it: normally within a minute, during an outage of the store as long as that lasts. An alert goes off after two hours without a success.
- When the database is lost while a school is being deleted, and the backup is from before that started, nothing repeats the rest of the school. Whoever ran the deletion runs it again.
- Without the list's keys, deletions work and their entries wait in the database, for 32 days at most. After a restore the server then stays closed.
- A release from before this one notes nothing. Deletions made during a rollback to it are missing from the list, and nothing shows that.
- The server can't tell when the old one died. `restore open` prints the marker's time, and a person compares the two.

Removed photos aren't on the list. The restored entry would still name the photo, the server can't change that, and the student sees both.

The alternatives were a hand-written setting that names ended schools (D122), which covers no account and depends on someone keeping it, and comparing with the old database after a restore, which fails when that one is lost.
