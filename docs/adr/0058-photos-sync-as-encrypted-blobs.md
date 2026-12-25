# Photos sync as encrypted blobs

Status: accepted 2026-12-24

A photo is a blob: the device pads it to a multiple of 64 KiB, encrypts it with a random key of its own and names it by the SHA-256 of the ciphertext. The key travels inside the row, in one reserved top-level field, `attachments`, which the engine reads in any table without knowing its schema. The names also travel in the envelope's `blobs` list, which the server reads and devices never trust. The server proxies `PUT` and `GET /api/blobs/<hash>` to a private S3 bucket and hands out no presigned URL, because the bucket's provider logs the address of whoever asks it.

An upload names the space it is for, and the server takes it only from a member, so a phone that doesn't know yet that its school left stores nothing under the account. The server takes a row that newly names a blob only if its account uploaded the blob or can already download it, and the bucket holds the object. Otherwise it answers `BlobsMissing`, and the device uploads and sends the command again. It answers a download only to a member of a space whose live row names the blob. So no device gets a row whose photo the server lacks, and knowing a hash grants nothing. An envelope without a list keeps the row's stored one, because an app from before blobs rewrites rows whose photos it can't see.

A blob goes 32 days after no row names it any more, in a daily run. A nightly backup lives 30 days and is forgotten by the next night's run, so none is older than 31 days, and a restored backup finds the photos its rows name. We promise that the file is gone 35 days after the removal reached our server. Both hold only while the two retentions stay apart: a backup kept longer than 31 days needs a longer time here, and there is room for two more days.

The 32 days run from the time the command carries, which is when the student removed the photo by their device's clock, and not from when the server or the job noticed. A photo no row names yet counts from the command that brings it, which the upload carries, so one that was added and removed offline goes in time too. A phone that was offline, and a device that sends a removal again after a restore of the server, would otherwise start the time over and pass the 35 days. The price: after a phone was offline for more than a day between a removal and its sync, a backup from in between can outlive the photo's file. A restore of that backup, once the device keeps the removal no longer (7 days, ADR 0021), shows the entry again with a photo that can't be loaded. The student had removed that photo, so we keep the promise about the file. A school's exit counts from its day for the same reason, so a deletion repeated after a restore doesn't start over.

The promise counts from the removal's arrival, because the server can't know of one on a phone that is offline. If that lasts longer than the 32 days, the file goes in the first run after the phone is back.

One gap stays open. A restore takes back the removals since its backup. Devices send those of their last 7 days again, but a phone that never comes back sends nothing, so an older or lost removal leaves the photo in its entry, with its file, until the student removes it again. The same happens when the phone that added the photo reconnects after the one that removed it: its addition is then the later change. Every change has this limit (ADR 0021).

A server from before this decision drops the lists of the rows it stores, and a day later nothing names their photos. So once a released app writes photos, the server never goes back to such a release.

A file without a row, as a restored database or an upload whose commit failed leaves it, takes its time from its upload, and stays at least two days once found. A server started on an empty or a wrong database finds every photo so, and those days are there to notice.

Rejected: a time that starts when the job first finds the blob unnamed, which a restore resets. A list of removals kept outside the database, which would close that gap: the restored row would name a photo we deleted, which the server can't edit out of an encrypted row, and a second store would have to keep in step. Photos as rows, which would put each into Postgres, its log and every backup. Rows before their photos, which leaves other devices with a gap for as long as the first stays offline. An upload check on the device alone, which a command sent again passes by.

Reasoning: [m4-3-blobs.md](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/m4-3-blobs.md).
