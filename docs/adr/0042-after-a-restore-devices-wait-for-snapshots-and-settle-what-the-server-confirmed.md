# After a restore, devices wait for snapshots and settle what the server confirmed

Status: accepted 2026-12-11

It refines what ADR 0021 has the device do after `EpochChanged`, and replaces what ADR 0040 says about a server that counts more commands than the device made.

A restore rewinds space versions, so a version the device saw before may name another row on the server now. From the moment a space's snapshot is due until it is whole, a `Seal` write based on a row version waits there; one based on no row, or on the device's own earlier command, goes. The device keeps the space's old rows on screen meanwhile, at version 0, which no row of the server's has, and the snapshot's last page removes those it didn't carry. Moving every space's version past the numbers used before the restore would also make a stale base fail, for old apps too, but the restored database doesn't know how far the lost history counted, so the restore procedure would need a margin and a step a forgotten rotation of the epoch skips.

A copy of the device's database, as a phone restored from its own backup, may have used its client id for other commands. The server answers a command it holds already from its log, by fingerprint, so what it answers is the device's own even when it counts more commands than the device made. Those settle with the pull, and only the rest moves to a new client id. When the server refuses a batch with `ClientUnknown`, the device sends it again in halves, down to one command, to find the first it holds as another's.

The protocol doesn't change, so an app one release back keeps working, with the old behavior. What remains: a `Seal` the copy sent and the device seals again has other bytes, so it goes under the new client id and can run twice.
