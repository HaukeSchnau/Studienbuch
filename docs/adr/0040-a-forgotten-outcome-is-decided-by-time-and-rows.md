# A forgotten outcome is decided by time and rows

Status: accepted 2026-12-11

[ADR 0042](0042-after-a-restore-devices-wait-for-snapshots-and-settle-what-the-server-confirmed.md) replaces what the second paragraph says about a server that counts more commands than the device made: the commands after the forgotten ids go again under the old id, and only those the server holds as another copy's move to a new one.

The command log keeps an entry 90 days after the server answered it, and then only the client's counter is left, as the privacy notice requires. Without the entry the server can't tell a command it ran from a different command under the same id, which a phone restored from a backup makes. Counting such an id as applied, as M4.4 did, lost the restored phone's new edit and every refusal a device picked up too late.

Since protocol 3 the server answers such an id `Forgotten`, and the last page of a pull names the forgotten ids and an instant they were all answered before: the start of the UTC day 89 days back. The device decides each of its commands among them in that page's transaction. One made more than 30 days after the instant can't be what the server ran, so it goes again under a new client id. An older one may be: if the server's rows hold its effect, alone or followed by the device's later commands the server ran, it counts as applied, and otherwise it shows as "Nicht übernommen" (`SyncClient.OutcomeUnknown`) with "Wiederholen", because sending it again could replace a newer edit from another device. The 30 days cover a device clock running ahead. The push stopped at the first forgotten id, so the server never compared the commands after it with its records, which may be another copy's after a restore: only the device's decisions settle, and the rest goes again, as it was sent, for the server to check. When a command is that new, or the server counts more commands than the device made, another copy certainly used the ids, and the rest goes under the new client id.

The server stores nothing new, so the notice stays as it is. A hash and an outcome kept per id would let the server decide alone, but for longer than the notice allows. An app on protocol 2 keeps getting `Applied`. What remains: a device whose clock ran more than 30 days ahead can run an old command twice, and a device that comes back locked shows its old encrypted commands as not taken.

Reasoning: [design/outcome-unknown.md](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/outcome-unknown.md).
