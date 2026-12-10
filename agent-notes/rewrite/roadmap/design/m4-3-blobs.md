# M4.3: how signatures and photos sync

Design for roadmap item M4.3, written 11.12.2026 on the bookmark `m4/blob-sync`. Design only; the
build starts after Hauke's OK. ADR draft: `docs/adr/0034-signatures-in-the-row-photos-as-blobs.md`
on the same bookmark. Page for Hauke: `design/m4-3-blobs.html`.

## The short version

- **Signatures are not blobs.** A drawn signature encodes to about 2 KB of SVG path data, so it
  goes into the row it signs, as an optional field, sealed with the row. Sync, offline, two
  devices, refusals and deletion then work through the path every encrypted row already takes. The
  first PR is signatures on Fehltage, with no server change, no bucket and no new engine code.
- **Photos are blobs.** The device encrypts a photo with a random key, names it by the SHA-256 of
  the ciphertext and uploads it to `PUT /api/blobs/<hash>`. The key travels inside the row, in one
  reserved field, `attachments`; the hash also travels in the envelope. The server accepts a row
  that lists a new hash only once that blob is uploaded, and reads the envelope to decide who may
  download a blob and when to delete it.
- Photos need an EU bucket that previews and beta don't have since R2 left (#189), and a native
  build for the camera. Neither blocks signatures.

This changes five things that `sync.md` section 6, `hosting.md` and `encryption.md` say about M4:

| Earlier design | Now | Why |
| --- | --- | --- |
| A signature is `{ image: BlobRef, signedAt, signerName }`, an SVG blob | A signature is path data inside the row | 2 KB doesn't need a second storage, a second upload and a "not there yet" state |
| The row syncs first; other devices show "Foto wird noch hochgeladen" until the photo arrives | The server takes a row with a new hash only after the upload, and answers `BlobsMissing` otherwise | No device ever holds a row whose photo the server lacks |
| `blob_ref`, a table the engine maintains on every write | The envelope's `blobs` list, indexed with GIN on `sync_row` | The reference lives in the row it belongs to, so the existing upsert keeps it current |
| Fields typed `Sync.BlobRef` anywhere in a table | One reserved top-level field, `attachments` | The engine finds a row's blobs without knowing its table, so an app one release back keeps them |
| Preview objects expire after 14 days | A preview's prefix goes when the preview goes | A long-lived preview would lose the photos its rows still show |

## What the brief asks, and where it lands

| Goal | Signature | Photo |
| --- | --- | --- |
| Encrypted on the device | sealed with its row (ADR 0022) | AES-256-GCM with a random per-photo key, before hashing |
| Stored in the blob store | no, in `sync_row.ct` | Garage in dev, the EU bucket in previews and beta |
| Tied to its row and space; membership is the read rule | it is part of the row | `GET` needs membership of a space whose live row lists the hash |
| Offline first | the row's outbox | the photo lands in the device's SQLite with the mutate and uploads when the device is online |
| Deleted when the row goes | with the row | `blob-gc`, 31 days after it first finds the blob unreferenced |
| Padded sizes, no plaintext, no names in keys | the row's power-of-two padding | 64 KiB steps; the object key is the ciphertext's hash |

## What LiveStore and Groundswell do, and what I took

- **LiveStore** (`~/context/livestorejs-livestore`, b7e3d4a of 25.11.) has no file support and no
  encryption. Its file-management page says to keep "the file metadata (e.g. url, name, size,
  type)" in the store and the content in S3, and its example is still a TODO. Taken: the split
  itself, metadata in the synced row and bytes beside it. Nothing else to take.
- **Groundswell** (`github.com/HaukeSchnau/Groundswell`, 30daf5d of 19.10.; it moved from the
  schnau-dev org, so `~/context/schnau-dev-Groundswell` was missing on every host until this run
  cloned it) has no blobs, attachments or binary payloads at all.
- **Legacy Flutter** (in production) stores each signature as an SVG file in the app's documents
  folder, named `absence-excuse-<id>-parent.svg`, and never syncs it. One parent signature covers
  every absence of a group (`fileNames`). The teacher signs after the parent, on the student's
  phone; an adult student needs only the teacher (`isOfAge`, scenario
  `adult-grade-teacher-confirmation.md`). Taken: vector strokes instead of pixels, the two signers
  and their order.

So there's no prior art to copy. The design below reuses our own row path wherever it can.

## Signatures in the row

### Format

`packages/core/src/signatures/Signature.ts`, a new module:

```ts
/** The box every signature is drawn on, 20:7 like the pad on a phone held upright. */
export const box = { width: 1000, height: 350 };

/**
 * SVG path data on `box`: per stroke an absolute move, then relative line segments in whole
 * units, such as "M120 210l3 -2 4 1". At most 6,144 characters.
 */
export const Strokes = Schema.String.check(Schema.isPattern(strokePattern), Schema.isMaxLength(6144));

export const Signature = Schema.Struct({
  /** A random UUID from the caller, so a later signature can name the one it follows. */
  id: Id,
  strokes: Strokes,
  /** The day it was signed, from the caller (ADR 0001). */
  signedOn: CivilTime.PlainDate,
  /** The signature this one confirms, such as the parent's that a teacher signs after. */
  follows: Schema.optional(Id),
});

/** The pad takes no stroke after this many. */
export const maxStrokes = 64;

/**
 * Scales the pad's points onto `box`, simplifies and encodes them in at most `room` characters
 * (6,144 or less). None without a stroke; `TooLarge` when not even each stroke's two ends fit.
 */
export const fromPoints = (strokes: ReadonlyArray<ReadonlyArray<Point>>, pad: Size, room: number): Result<Option<Strokes>, TooLarge>
```

- `fromPoints` simplifies each stroke with Ramer-Douglas-Peucker at a tolerance of 1 unit, and
  doubles the tolerance until the result fits `room`. Above the box's diagonal (2,048 is the first
  doubling past it) every stroke shrinks to its two ends, at most 20 characters such as
  `M1000 350l-1000 -350`, so 64 strokes always fit in 1,280: the cap
  is never a refusal the user sees. `SignaturePad` stops taking strokes at 64 and says so
  ("Zu viele Striche. Bitte neu unterschreiben."). A tap becomes `M x yl0 0`, which round caps draw
  as a dot.
- The pattern requires at least one stroke, which closes legacy's open decision "an empty
  signature can be confirmed" (`docs/product/legacy-behavior/open-decisions.md`).
- `SignatureView` in `packages/domain-ui` draws it with react-native-svg's `Path` on a
  `0 0 1000 350` viewBox. `SignaturePad` collects points through React Native's responder events
  (`onResponderGrant`, `onResponderMove`), which react-native-web supports, so no gesture library
  and no native module is needed. The first PR can therefore ship as a JS update.

### How big a signature gets

Synthetic strokes (sums of sines sampled like touch events, quantized to the pad's pixels), encoded
as above. Real handwriting may differ, so the 6 KiB cap leaves headroom:

| Drawing | Raw points | Tolerance 1 | Tolerance 2 | Tolerance 4 |
| --- | --- | --- | --- | --- |
| 3 short strokes, 60 Hz | 126 | 666 B | 633 B | 561 B |
| 4 strokes, 1.2 s each, 120 Hz | 576 | 1,949 B | 1,561 B | 1,125 B |
| 7 strokes, 1.6 s each, 120 Hz | 1,344 | 3,438 B | 2,509 B | 1,844 B |
| 10 strokes, 2.5 s each, 240 Hz | 6,000 | 4,791 B | 3,601 B | 2,602 B |

A sealed row holds at most 32 KiB of padded plaintext (`Command.maxSealedBytes` is 64 KiB of
ciphertext, and padding goes in powers of two): 32,756 bytes of row JSON for `Absence`. An
absence of one day takes a few hundred bytes. Nothing in #223's schema bounds the course list,
though, and a term-long absence with 12 courses and 100 lessons each needs about 16 KB. So the
sign screen passes `fromPoints` the room the row has left, at most 6,144, and a huge absence gets
a coarser drawing. `fromPoints` stops at the two-ends form, and if that doesn't fit either it
returns `TooLarge`, which the sign screen shows instead of sending a command ("Dieser Fehltag ist
zu lang für eine Unterschrift. Teile ihn auf."). That takes a row of about 31 KB, some 2,400
lessons at 13 bytes each. The device's existing check (`Refusal.TooLarge` at mutate, `SyncClient.ts:417`) stays the
last line.

### On the row

On `Absence` (PR #223, bookmark `m4/fehltage`, head 3090f314), two optional fields, additive as
#223's description promises:

```ts
fields: {
  termId, days, reason, courses,
  /** The parent's or guardian's, for a student who isn't of age. */
  parentSignature: Schema.optional(Signature.Signature),
  /** The teacher's, drawn on the student's device as in the paper Studienbuch. */
  teacherSignature: Schema.optional(Signature.Signature),
}
```

One mutator signs and unsigns:

```ts
export const sign = Sync.mutator("absence.sign", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    signer: Schema.Literals(["parent", "teacher"]),
    /** `null` removes the signer's signature. */
    signature: Schema.NullOr(Signature.Signature),
  }),
  error: NotFound,
  writes: [Row],
  ...
});
```

- It writes with `tx.patch`, which keeps fields a newer app added (`Tx.ts`, `keepUndeclaredFields`).
- `Absence.NotFound` when another device deleted it first. A second signature of the same signer
  replaces the first; two devices signing at once end with the last arrival (D26).
- The order lives in the data, not in a check. For a student who isn't of age, the sign screen
  sets the teacher's `follows` to the id of the parent's signature it showed. `Absence.excused(row,
  ofAge)` holds when the teacher has signed and, unless the student is of age, the parent has too
  and the teacher's `follows` names the parent's current signature. A parent signature replaced or
  removed later leaves the teacher's in the row but no longer counting, whichever device was offline
  when, so a replay can't put the signatures in the wrong order. The mutator checks nothing about
  order; a drawing proves nothing about identity (glossary).
- The screen offers the next signer: parent, then teacher, or only the teacher when
  `NotebookProfile` marks the student as of age. The list shows "entschuldigt" or "Unterschrift
  fehlt", as the landing page's `AbsenceCard` stand-in already does, and a teacher signature that
  no longer counts as "Lehrkraft muss neu unterschreiben".
- `absence.delete` stays as it is and deletes a signed absence with its signatures. Its question
  says so once the absence has one ("Die Unterschriften werden mitgelöscht").
- If Hauke picks parent only (question 2), `teacherSignature`, `signer` and `follows` drop out and
  the mutator takes just the signature.

`Grade` reuses `Signature` the same way when grades get signatures (teacher first, then parent,
per `grade-signature-sequence.md`), with its own `grade.sign`. `Grade.counted` then stops treating
every grade as confirmed.

### What the server learns

An unsigned absence pads to 1 or 2 KiB, a signed one to 2, 4 or 8 KiB depending on the drawing.
On the page's pad, a four-stroke synthetic name took 1,098 bytes and a 2 KiB row; a dense
12-stroke scribble went over the cap at tolerance 2 and took 3,767 bytes at tolerance 4, in an
8 KiB row. The server sees a notebook row grow at the moment a parent signs. A blob would have
shown the same thing as an upload next to the push. The privacy notice already names "Unterschriften" among the
contents that reach the server only encrypted, so no legal text changes.

### Every surface

- Platforms: responder events and react-native-svg run on iOS, Android and the web.
- Apps: the landing page's `AbsenceCard` stand-in already draws "entschuldigt" states; the app
  catches up with it. The console never sees absences.
- Offline, two devices, refusals: the row path, unchanged. `NotFound` shows as "Nicht übernommen".
- Table class: encrypted only.
- Old clients: the app one release back keeps the unknown fields when it rewrites a row
  ("keeps the rest, also a newer app's field" in `Grade.test.ts`), and shows a signed absence as
  unsigned. `Absence` has no update mutator yet, so it never rewrites one.
- Reverse states: remove a signature, delete the absence, and see both in the list.

## Photos as blobs

### The format

```text
key    = 32 random bytes, one per photo
ct     = nonce(12) || AES-256-GCM(key, nonce, pad(bytes), aad = "stu.blob.v1")
pad(x) = x || 0x80 || 0x00..., to a multiple of 65,536 bytes, at most 4 MiB
hash   = lowercase hex SHA-256 of ct
```

- `SealedBlob.seal` and `open` live in `packages/e2ee/src/blobs/`, beside `SealedRow`, over the
  same `CryptoSuite`. The AAD binds no row or space, so a photo can move to another row or space
  later without being encrypted again; the random key already makes every blob distinct.
- The capture downscales to 2,048 px on the long edge and re-encodes as JPEG at quality 0.75,
  which drops EXIF and its GPS position. My estimate, not measured: a few hundred KB, so a photo
  takes four to ten 64 KiB steps. PR 3 measures it on real photos and sets the numbers. The device
  checks the 4 MiB cap before the mutate, as it checks a row's size today.

### One reserved field per row

A row keeps its blobs in one reserved top-level field, `attachments`, an array of `Sync.BlobRef`
from `@stu/sync`'s root:

```ts
export const BlobRef = Schema.Struct({
  blob: BlobId,             // the hash
  key: BlobKey,             // base64url, 43 characters
  type: Schema.Literals(["image/jpeg"]),
  width: Schema.Int,
  height: Schema.Int,       // so a screen lays out before it decodes
});

export const Row = Sync.table("Homework", {
  class: "encrypted",
  fields: { ... },
  attachments: 4,           // adds `attachments: optional(Array(BlobRef))`, at most 4
  ...
});
```

- The engine reads `attachments` from a row's raw JSON, whatever its table. It never searches the
  row, and no other field can hold a blob.
- `Tx.patch` keeps top-level fields a table doesn't declare (`keepUndeclaredFields`), so an app
  that doesn't know a table's attachments yet keeps them when a mutator patches the row. A mutator
  that writes a whole row with `put` drops them, as it drops any newer field; mutators that change
  a row patch it, as `grade.update` does.
- Homework's photos are its attachments. An Attest would be an `Absence`'s.

### On the device

```mermaid
sequenceDiagram
  participant U as Student
  participant A as Device A
  participant S as apps/server
  participant O as Bucket
  participant B as Device B
  U->>A: takes a photo, in flight mode
  A->>A: downscale, re-encode, seal, hash
  A->>A: one transaction: sync_blob row, mutate, outbox
  A->>A: the homework shows the photo at once
  Note over A: back online
  par uploader
    A->>S: PUT /api/blobs/hash
    S->>S: signed in, size, hash, quota, hash lock
    S->>O: PutObject blobs/hash
    S-->>A: 204
  and push
    A->>S: Seal, envelope blobs = [hash]
    S->>S: new hash uploaded by A, or downloadable by A?
    alt not yet
      S-->>A: BlobsMissing [hash]
      A->>A: wait for the upload, send the same Seal again
    else yes
      S->>S: store the row, envelope lists the hash
    end
  end
  B->>S: pull, gets the sealed row
  B->>B: opens it, reads attachments, queues the download
  B->>S: GET /api/blobs/hash
  S->>S: member of a space whose live row lists hash?
  S-->>B: ciphertext
  B->>B: check hash, store in sync_blob, decrypt to show
```

- **Storage.** `sync_blob(hash primary key, ct blob, made_by, uploaded_at)` in the device's
  SQLite, where `made_by` is the mutation id of the command that stored a blob made here.
  SQLCipher on iOS and Android, OPFS on the web: one storage on all three platforms, no
  file-system adapter, and the photo lands in the same transaction as its mutate and outbox entry,
  as the offline rule asks. Signing out deletes the database and the photos with it.
- **Mutate.** `client.mutate(Homework.addPhoto, args, { blobs: [sealed] })`. The engine stores the
  blobs in the mutate's transaction and dies if a blob isn't in the `attachments` of a row the run
  wrote.
- **Upload.** An uploader fiber uploads each blob made here as soon as the device is online, oldest
  first. The push doesn't wait for it.
- **`BlobsMissing`.** The server takes a write that lists a new hash only once that blob is
  uploaded (below). Otherwise it answers `BlobsMissing { hashes }`, a retry like `NoKeyRecord`:
  nothing is applied and the mutation id stays unused. The device uploads those hashes and sends
  the same Seal again. One answer covers a push that overtakes its upload, a saved Seal resent
  after a month offline whose upload `blob-gc` removed meanwhile (`Replication.ts` resends a saved
  Seal without sealing it again), and the re-push after a restore.
- **A refused upload.** An account over its quota gets 507, which is final. The device refuses
  the one command that stored the blob (`made_by`) with `Blob.QuotaFull`, as a server refusal
  would: it keeps the reason, uses the id with an empty Seal, and replays the later commands
  without that command's effect. A later title edit then writes the homework without the photo,
  no longer lists the hash, and goes through. The server never applied the refused command,
  because its blob was never uploaded. The photo shows "Nicht übernommen" with its reason. A
  device that gets `BlobsMissing` for a blob it no longer holds, which only a bug causes, refuses
  the command the same way.
- **Download.** After each pull, every hash in a local row's `attachments` that `sync_blob` lacks
  goes into a download queue. The device checks the hash before it stores the bytes. A 404 marks
  the blob missing until the next start, and the screen shows "Foto nicht verfügbar". Since the
  server takes no reference without its upload, that happens only after a revoked membership.
- **Eager.** A device holds every blob its rows reference, as it holds the rows (question 4).
  At 200 photos a year and the estimate above, that's under 100 MB per device. A public computer
  (ADR 0030) keeps the database in memory, so there it downloads a photo only when a screen shows
  it.
- **Local cleanup.** After a pull and at start, the device deletes `sync_blob` rows that no base
  row, pending row or waiting command lists, except a blob made here whose command (`made_by`) is
  still in the settled history: a restore re-pushes that history (ADR 0021, kept 7 days after
  settling), and a command that added a photo since removed then still has its bytes to upload.
  The renumbering after a restore (`Outbox.ts`) remaps `made_by` with the waiting commands and
  clears it for the settled ones it forgets, so an old id can't match a new command.

### On the server

- **Routes.** `PUT` and `GET /api/blobs/<hash>` in `packages/sync/src/server/Blobs.ts`, behind the
  session the RPC routes use. They are plain HTTP, not RPC, so the body isn't base64 in JSON.
  The bucket is private and only the server holds a key: no presigned URLs, no CORS.
- **Tables.** `blob(hash, account_id, bytes, uploaded_at, unreferenced_since)`, one row per hash and
  uploader, `unique (hash, account_id) nulls not distinct`, because an object adopted after a
  restore has no uploader. Two accounts share a hash only when one uploads bytes it downloaded.
- **One lock per hash.** The upload, the reference check and `blob-gc`'s delete each take
  `pg_advisory_xact_lock` on the hash (the check a shared one) before they look at its rows, so a
  delete can't interleave with an upload or a new reference (lessons.md, "Lock a stable thing").
- **PUT** reads the body (at most 4 MiB plus 28 bytes, so buffering is fine), checks that its
  length is 28 plus a multiple of 65,536, checks the SHA-256, takes the hash's lock, checks the
  quota, writes `PutObject` with `x-amz-checksum-sha256` and upserts the account's row with
  `uploaded_at = now()` and `unreferenced_since = null`. It writes the object every time: the
  bytes are the same, and a write keeps an object that `blob-gc` was about to delete. The quota is
  1 GiB of stored blobs per account, about 2,500 photos; a hash the account already uploaded
  doesn't count again. It stops abuse, not honest students, so uploads running at the same time
  may pass it together; no lock per account.
- **The envelope.** `SealedRow.Envelope` gains `blobs: Schema.optional(Schema.Array(BlobId))`, at
  most 8, outside the AAD as `encryption.md` planned. Devices never trust it: they read keys and
  hashes from the decrypted row. `SealCommand` refuses more than 8 as `Sync.TooLarge`. Today it
  stores the envelope it decoded (`SealCommand.ts`, the upsert into `sync_row`), so the upsert,
  inside the locked transaction, has to handle three cases itself:
  - present, even empty: the row's complete list, which replaces the stored one;
  - absent, on a write with ciphertext: the stored list stays, because an app from before blobs
    rewrites a row with photos it can't see;
  - a delete has no ciphertext and no list, so its references go.
- **New references.** A write's new hashes are those its list has and the stored row's doesn't.
  Under the hash's shared lock, each needs a `blob` row of the writing account, or must be
  downloadable by that account already through another live row (the GET rule below), and its
  object must exist (`HeadObject`). The bucket, not the table, says whether bytes exist: a restore
  can bring back a `blob` row whose object `blob-gc` deleted later. Otherwise the answer is
  `BlobsMissing`. An accepted reference clears the hash's `unreferenced_since` in the same
  transaction, so a reference that comes and goes between two `blob-gc` runs still restarts the
  clock. Knowing a hash grants nothing: a reference needs an upload or existing access, and a
  download needs a reference. The `HeadObject` runs only for hashes new to a row, once per photo
  added, while the command holds its space's lock.
- **References live in the envelope.** A GIN index finds the rows that list a hash:
  `create index sync_row_blobs on sync_row using gin ((envelope -> 'blobs') jsonb_path_ops)`.
  The upsert keeps it current; nothing else writes references.
- **GET** answers the ciphertext when this query finds a row, and 404 otherwise, with the same
  answer for "doesn't exist" and "not yours":

  ```sql
  select 1 from sync_row r join space_member m on m.space_id = r.space_id
  where r.envelope -> 'blobs' @> jsonb_build_array($hash) and r.ct is not null
    and m.account_id = $account
  limit 1
  ```

  `Cache-Control: no-store`, because the device keeps its own copy in SQLite.
- **`blob-gc`**, a daily job (ADR 0011):
  1. for each hash, under its lock, clears `unreferenced_since` when some live row lists it, and
     sets it to `now()` when none does and it has none yet, so the clock starts when the job first
     sees a blob unreferenced, a reference that lands meanwhile waits for the lock instead of being
     overwritten, and missed runs only delay a deletion;
  2. for each hash unreferenced for more than 31 days, one day more than the PITR window, takes the
     hash's lock, checks again that `unreferenced_since` is that old and that no live row lists
     it, deletes the object and then its rows; if the transaction fails after the object went,
     the row that stays is harmless, because a new reference checks the object;
  3. once a week lists the bucket and adopts objects without a row, as a restore leaves them, with
     `account_id = null`: no account pays for them, and step 1 starts their clock.

### Old clients

The server deploys first and accepts envelopes with and without `blobs`. The app one release back
keeps a row's `attachments` when it patches the row, and its envelope without a list keeps the
stored references. An app that knows blobs reads them from `attachments` in any table, so a later
release that gives another table attachments needs no second rollout. The engine's `Envelope`
decoder ignores unknown keys (Effect's default), and the device stores envelopes as received
(`Protocol.Sealed`). Only apps that send `blobs` can get `BlobsMissing`, so older apps never see
the new answer.

### Restore

A restore rolls back Postgres, not the bucket. A blob goes at least 31 days after `blob-gc` first
saw it unreferenced, so rows restored to any point in the PITR window still find their blobs.
Devices re-push the last 7 days of commands (ADR 0021). Their new references meet `blob` rows the
restore lost, so they get `BlobsMissing`, upload again and succeed. Objects that nothing lists any
more get adopted and age out.

### What the server and the bucket see

- The server: per row, how many blobs it lists and their hashes; per blob, its size in 64 KiB
  steps, when it was uploaded and by which account; per download, which account fetched which
  hash and when. The privacy claim already names "padded sizes" and "activity times".
- The bucket: object names `blobs/<hash>` under `S3_PREFIX`, sizes and times, and the server's
  key. The hash of ciphertext under a random key says nothing about the photo.
- Deleting a row or an account leaves the ciphertext in the bucket for 31 to 32 days, without any
  key on the server. The legal thread should check that the notice's deletion promises allow
  this before photos ship.

### Provider and what the infrastructure needs

- Dev: Garage, as `devenv.nix` runs it today.
- CI: `serverSmoke` and the sync server tests need Garage in their sandbox.
- Previews and beta: nothing since #189. Photos need one EU bucket for previews, with a prefix per
  preview that the stack deletes when it destroys the preview, as it drops the preview's database,
  and no lifecycle rule; one bucket for beta; keys in SOPS; `deploy/platform/fleet.ts` passes
  `S3_*` again; and the provider in `Operator.ts` and Anlage 2. Hetzner or Scaleway follows the Urbs decision on the backups (workpaper of 27.11.).
  Hetzner's 64 KB minimum object size matches the 64 KiB steps.
- The S3 client: `@distilled.cloud/aws4signer` signs Effect `HttpClient` requests. Its
  `1.0.0-rc.18` takes Effect `^4.0.5`; every later release needs Effect 4.1. Calls: `PutObject`,
  `GetObject`, `DeleteObject`, `ListObjectsV2`.
- The ingress accepts 4 MiB bodies on `/api/blobs`.

## Rejected

- **Signatures as blobs** (`sync.md` 6's A6 shape): all of the blob machinery for 2 KB, a second
  upload per signature, and a state where the row arrives before its drawing.
- **Signatures as PNG**, which legacy's package could also write: pixels blur on a 3x screen,
  and each platform needs its own image encoder. Path data draws sharp at any size and is plain
  text.
- **Photos as chunked sealed rows in Postgres.** No bucket, no routes, nothing new to sync. But a
  school year of photos goes into Postgres, its WAL and every nightly backup, and a device's
  first pull carries every photo before the rows a screen needs. Worth keeping in mind if the
  bucket never comes.
- **Presigned URLs** to the bucket: no proxy, but bucket endpoints and CORS in every client, and a
  time-limited token instead of membership as the read rule.
- **Rows first, blobs later** (`sync.md` 6): other devices hold a row without its photo for as long
  as the first device stays offline after the push, and need a second waiting state.
- **An upload gate on the device only** (this design's first draft): `Replication.ts` resends a
  saved Seal without sealing it again, so a gate in `Sealing.seal` missed a resend after
  `blob-gc` had removed the upload. The server's check holds on every path.
- **Random blob ids.** A `PUT` could then overwrite another blob, and Garage has no conditional
  writes. A content hash makes a repeated `PUT` harmless.
- **A `blob_ref` table** maintained on every write: a second copy of what the envelope says, which
  every write path must keep in step.
- **Blob fields anywhere in a table**, found through the table's schema, which an older app lacks
  for a newer field, or by scanning the JSON for objects shaped like a `BlobRef` (the first draft),
  which would pull any later object with `blob` and `key` fields into access checks and deletion.
- **A lifecycle rule on the preview bucket**, as `hosting.md` planned: it deletes photos that a
  preview older than 14 days still shows.

## The pull requests

### PR 1: Fehltage get signatures (now)

Stacked on #223 (`m4/fehltage`, head 3090f314) until it merges. Effort xhigh is not needed: no
engine, crypto or server change, so high.

- `packages/core/src/signatures/Signature.ts` (+ test): `box`, `Strokes`, `Signature`,
  `maxStrokes`, `fromPoints` with simplification and `room`. Tests: 64 taps and 64 long strokes
  fit 6,144 and a smaller `room`, and the result parses; an empty drawing is `None`; a tap encodes
  as a dot; the pattern refuses junk.
- `packages/core/src/absences/Absence.ts` (+ test): the two fields, `absence.sign` with
  `tx.patch`, `NotFound`, `excused`. Tests: sign, replace, remove, `NotFound`; `excused` for minors
  and adults, and false once the parent's signature was replaced after the teacher's, in either
  order of arrival. Schema 9.
- `packages/domain-ui/src/signature/`: `SignaturePad` (points in, strokes out, "Löschen" to clear,
  no stroke after 64) and `SignatureView`.
- `apps/app/src/features/absences/`: a sign screen at `/fehltage/<id>/unterschreiben` that names
  the signer ("Unterschrift der Eltern", "Unterschrift der Lehrkraft"), "Entschuldigen" on each
  unexcused absence, the state in the list and the Übersicht card, the delete question, refusals.
- `apps/server/src/demo/DemoNotebooks.ts`: one excused absence for Lena.
- Atlas (the new core module), `confirm-minor-absence-in-order.md`, the legacy open decision on
  empty signatures, and the E2E scenario if `apps/e2e` covers Fehltage.
- Proof: web 390 and 1280, iOS and Android (a JS update, so a bundle swap suffices), `?device=a`
  and `?device=b`, offline sign then reconnect, the old web build against the new server.

### PR 2: blobs in the engine and the server (when photos are next)

Effort xhigh (encryption and sync), review budget 5. Merges without a deployed bucket: without
`S3_*` the routes answer 503 and no client calls them yet.

- `packages/e2ee/src/blobs/SealedBlob.ts` with test vectors.
- `packages/sync`: `BlobRef`, `BlobId`, the `attachments` option of `Sync.table`, the envelope's
  `blobs`, `SealCommand`'s three envelope cases, its cap and the new-reference check,
  `BlobsMissing` in the protocol, `server/Blobs.ts` (routes, quota, `blob` table, the hash lock,
  the GC job), `client/Blobs.ts` (`sync_blob`, uploader, downloader, the answer to
  `BlobsMissing`, cleanup), `Blob.QuotaFull`, and a `BlobStore` port with a memory fake.
- `apps/server/src/infra/blobs/`: the S3 adapter over aws4signer; `serverSmoke` round-trips a blob.
- Simulation: photos added offline on two devices converge; the leak invariant covers the blob
  store; a photo survives an old client's patch.
- Tests: upload refused on a wrong hash, a wrong length and over quota; a write listing a hash its
  account neither uploaded nor can download gets `BlobsMissing`, and so do a saved Seal resent
  after GC removed its upload and a `blob` row without its object, each succeeding after the
  upload; `GET` after the row's delete is 404; envelope absent keeps, present replaces, delete
  clears; GC keeps a blob unreferenced for 30 days and deletes one at 32, a missed run doesn't
  shorten that, and a reference between two runs restarts it; an upload during GC's delete keeps
  its object; a quota refusal refuses only the command that stored the photo, and a later edit of
  the same homework goes through.

### PR 3: homework photos (needs the bucket and a native build)

`expo-image-picker` and `expo-image-manipulator` on iOS and Android, a file input and a canvas on
the web; `attachments: 4` on `Homework`; the photo strip on the homework sheet. Needs: the bucket on previews and
beta, a store build for the new native modules, and the provider in the privacy notice. An Attest
on `Absence` follows the same way.

## Open questions for Hauke

1. **Signatures in the row instead of as blobs?** Recommended: yes. It needs no bucket, no upload
   and no garbage collection, and signatures can ship now while photos wait for the EU bucket.
   The cost is a 6 KiB cap per drawing, which simplification keeps out of the user's way.
2. **Who signs a Fehltag?** Recommended: the parent, then the teacher, on the student's phone, as
   legacy and the paper Studienbuch do; a student of age needs only the teacher. The other option
   is the parent alone, as M4.2's text says. A teacher drawing on the student's phone sends nothing
   to the school, so D93 holds either way. The answer decides whether the row gets one field or two.
3. **Can a signed Fehltag be deleted?** Recommended: yes, and the question says the signatures go
   with it. It is the student's own note and a drawing proves nothing. Legacy instead hid
   "Löschen" once both had signed.
4. **Does every device download every photo?** Recommended: yes, in the background after each
   pull, as rows sync, so photos show offline; under 100 MB a year by my estimate. The other option
   downloads a photo when a screen first shows it, which saves storage and fails offline.

Photos also need the EU bucket and its tokens, which the platform thread asked for on 10.12.
("EU tokens"). Signatures don't.

## Follow-ups

- **A teacher's confirmation that proves something.** In the Lernplattform tier the teacher's drawn
  signature can become an Ed25519 signature over a grade's commitment (`encryption.md` section 7),
  and the drawing stays only for parents.
- **`architecture.md` names ADR 0029 for blobs.** That number went to planner-first; this design
  uses 0034 (0033 is taken by `fix/preview-never-blocks-merge`). The ADR table and C12 there need
  the new number and the bucket's state.
- **`hosting.md`'s 25 MB ingress and 16 MiB cap** shrink to 4 MiB with this design.
- **`CLAUDE.md` and `m1-brief-common.md` point at `~/context/schnau-dev-Groundswell`.** The repo is
  now `github.com/HaukeSchnau/Groundswell`; this run cloned it to that path on dev-hauke only.
