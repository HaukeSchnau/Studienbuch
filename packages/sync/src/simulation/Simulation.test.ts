/**
 * The simulation as the gate for engine changes, on PGlite and PostgreSQL 18. Every run checks a
 * fixed number of workloads from a fixed seed. The nightly `simulation-soak` in .calder/ci.ts raises
 * `SIMULATION_RUNS` and takes the date as `SIMULATION_SEED`. A failure prints its
 * `SIMULATION_REPLAY` token and its trace.
 */
import { NodeFileSystem } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { PgliteClient } from "@effect/sql-pglite";
import { describe, expect, layer } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import { Listener } from "../server/Listener.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Leaks } from "./Leaks.ts";
import { Recorder } from "./Recorder.ts";
import { Simulation } from "./Simulation.ts";

/** Every kind of step at least once, in an order where most of them do something. */
const tour: Simulation.Workload = {
  seed: 7,
  steps: [
    // A restored phone makes a different command #1 than the one the server applied.
    Simulation.Backup.make({ device: "a" }),
    Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
    Simulation.Sync.make({ device: "a" }),
    Simulation.Restore.make({ device: "a" }),
    Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
    Simulation.Sync.make({ device: "a" }),
    // b starts without the account's key: its note waits, and a's arrives as ciphertext.
    Simulation.Lock.make({ device: "b" }),
    Simulation.Add.make({ device: "a", course: "course-de" }),
    Simulation.Add.make({ device: "b", course: "course-de" }),
    Simulation.Sync.make({ device: "a" }),
    Simulation.Sync.make({ device: "b" }),
    Simulation.Unlock.make({ device: "b" }),
    Simulation.Rename.make({ device: "a", pick: 0 }),
    Simulation.Toggle.make({ device: "b", pick: 1, done: true }),
    // Lena photographs the board on both phones, and one note goes with its photo.
    Simulation.Attach.make({ device: "a", pick: 0 }),
    Simulation.Attach.make({ device: "b", pick: 1 }),
    Simulation.Remove.make({ device: "b", pick: 0 }),
    Simulation.Pin.make({ device: "a", course: "course-de" }),
    Simulation.Unpin.make({ device: "b", course: "course-de" }),
    // Lena's phone on the next build writes over the profile that a set. b holds it unopened, so
    // it can't set it.
    Simulation.Name.make({ device: "a" }),
    // A pin under the profile's id, which a refuses itself.
    Simulation.Misplace.make({ device: "a" }),
    Simulation.Sync.make({ device: "a" }),
    Simulation.NewerFormat.make({ account: "lena" }),
    Simulation.Sync.make({ device: "b" }),
    Simulation.Name.make({ device: "b" }),
    Simulation.Crash.make({ device: "a" }),
    Simulation.Sync.make({ device: "a" }),
    Simulation.Offline.make({ device: "b", offline: true }),
    Simulation.CrashDuringChoose.make({ device: "b", courses: ["course-de"], statement: 6 }),
    Simulation.Offline.make({ device: "b", offline: false }),
    Simulation.CrashBeforeQueue.make({ device: "a", courses: ["course-ma"] }),
    Simulation.CrashDuringWriteAll.make({
      device: "b",
      courses: ["course-de"],
      notes: 1,
      statement: 12,
    }),
    Simulation.WriteAll.make({ device: "b", courses: ["course-de"], notes: 1 }),
    Simulation.ForgeChoice.make({ device: "a" }),
    Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
    Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
    Simulation.Latency.make({ device: "c", millis: 300 }),
    Simulation.Fault.make({ device: "c", fault: "duplicateNextPush" }),
    // The push's answer and the poke for c's own write come back to back.
    Simulation.Fault.make({ device: "c", fault: "reorderNext" }),
    Simulation.Choose.make({ device: "c", courses: ["course-de"] }),
    Simulation.Sync.make({ device: "a" }),
    Simulation.Sync.make({ device: "c" }),
    // Tom's only device writes his notebook's first note locked, and unlocks only as the run ends.
    Simulation.Lock.make({ device: "c" }),
    Simulation.Add.make({ device: "c", course: "course-de" }),
    Simulation.Offer.make({ course: "course-ma", offered: false }),
    Simulation.OfferDuringPulls.make({ course: "course-bio", offered: false }),
    // The second commits new rows while a pull reads, which only its snapshot keeps out.
    Simulation.OfferDuringPulls.make({ course: "course-bio", offered: true }),
    Simulation.Admit.make({ account: "tom", admitted: false }),
    Simulation.Fault.make({ device: "b", fault: "reorderNext" }),
    Simulation.Sever.make({ device: "b" }),
    Simulation.CrashDuringSync.make({ device: "b", statement: 20 }),
    Simulation.Admit.make({ account: "tom", admitted: true }),
    Simulation.ForgeUnreadable.make({ device: "a", unknownMutator: true }),
    Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
    Simulation.ForgeUnreadable.make({ device: "c", unknownMutator: false }),
    Simulation.Choose.make({ device: "c", courses: ["course-bio"] }),
    Simulation.Dismiss.make({ device: "a" }),
    Simulation.Wait.make({ millis: 60_000 }),
  ],
};

/** A fixed case, and trace lines that show it reached the state it is named for. */
interface Case extends Simulation.Workload {
  readonly reaches?: ReadonlyArray<string>;
  /**
   * Its state depends on how long the database takes to answer, which PostgreSQL 18 decides in real
   * time, so `reaches` holds on PGlite only.
   */
  readonly timed?: boolean;
}

/** One note on both of Lena's phones. */
const oneNote = [
  Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Add.make({ device: "a", course: "course-de" }),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Sync.make({ device: "b" }),
];

/**
 * b renews and pulls its box, then stays offline while a restore of the server takes the renewal
 * back and a renews on the restored chain. b comes back over a slow link, goes offline again after
 * `quarters` quarter seconds, pins a course and syncs.
 */
const snapshotDue = (quarters: number) => [
  Simulation.Pin.make({ device: "a", course: "course-bio" }),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.ServerBackup.make({}),
  Simulation.Renew.make({ device: "b" }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.Offline.make({ device: "b", offline: true }),
  Simulation.ServerRestore.make({}),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Renew.make({ device: "a" }),
  Simulation.Latency.make({ device: "b", millis: 1_000 }),
  Simulation.Offline.make({ device: "b", offline: false }),
  // Steps of a quarter second let each answer land before the clock moves on.
  ...Array.from({ length: quarters }, () => Simulation.Wait.make({ millis: 250 })),
  Simulation.Offline.make({ device: "b", offline: true }),
  Simulation.Pin.make({ device: "b", course: "course-ma" }),
  Simulation.Offline.make({ device: "b", offline: false }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.Sync.make({ device: "a" }),
];

/**
 * b renews, and a restore of the server takes the renewal back. a renews on the restored chain,
 * which opens epoch 1 again with another key. b, whose pin the chain now forks under, pins a course.
 */
const forked = [
  Simulation.Pin.make({ device: "a", course: "course-bio" }),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.ServerBackup.make({}),
  Simulation.Renew.make({ device: "b" }),
  Simulation.ServerRestore.make({}),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Renew.make({ device: "a" }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.Pin.make({ device: "b", course: "course-ma" }),
  Simulation.Sync.make({ device: "b" }),
  Simulation.Sync.make({ device: "a" }),
];

/** One note on a and b, both synced. */
const held: ReadonlyArray<Simulation.Step> = [
  Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
  Simulation.Add.make({ device: "a", course: "course-de" }),
  Simulation.Sync.make({ device: "a" }),
  Simulation.Sync.make({ device: "b" }),
];

/** As {@link held}, then a renames the note while b is offline. */
const apart: ReadonlyArray<Simulation.Step> = [
  ...held,
  Simulation.Offline.make({ device: "b", offline: true }),
  Simulation.Rename.make({ device: "a", pick: 0 }),
];

/** a's changes reach the server first, then b comes back. */
const together: ReadonlyArray<Simulation.Step> = [
  Simulation.Sync.make({ device: "a" }),
  Simulation.Offline.make({ device: "b", offline: false }),
  Simulation.Sync.make({ device: "b" }),
];

/**
 * Small workloads, each the shortest path to one guard, which random workloads reach only now and
 * then.
 */
const cases = {
  "a write reaches a connected, idle device by a poke": {
    seed: 1,
    steps: [
      Simulation.Sync.make({ device: "b" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
    ],
  },
  "a student who leaves the school loses it on a device that sat idle": {
    seed: 2,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Admit.make({ account: "lena", admitted: false }),
    ],
  },
  "a refusal comes with the last page of a pull that spans pages": {
    seed: 3,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.ForgeChoice.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Offer.make({ course: "course-ma", offered: false }),
      Simulation.Offer.make({ course: "course-de", offered: false }),
      Simulation.Offer.make({ course: "course-bio", offered: false }),
      Simulation.Offline.make({ device: "a", offline: false }),
    ],
  },
  // Both seal under a key of their own. The loser's must give way to the winner's.
  "two devices of one account write the notebook's first notes at once": {
    seed: 4,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Add.make({ device: "b", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // b seals under its own key, then dies with the push on its way and starts locked. It can't
  // open a's key box, so only its own key would seal, and only b would read what it sealed.
  "a device that loses the first write while locked waits for the winner's key": {
    seed: 5,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Add.make({ device: "b", course: "course-de" }),
      Simulation.Latency.make({ device: "b", millis: 2_000 }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Wait.make({ millis: 1_000 }),
      Simulation.Lock.make({ device: "b" }),
      Simulation.Latency.make({ device: "b", millis: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Unlock.make({ device: "b" }),
    ],
    // b sealed its note under its own key, and the lock came before the server's answer.
    reaches: ['10 {"_tag":"Lock","device":"b"} locked, 1 sealed command kept'],
  },
  // The server applied the Seal. Sent again with new bytes, it would answer `ClientUnknown`.
  "a sealed push whose answer was lost goes again byte for byte": {
    seed: 6,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ["  a fired dropNextResponse: Sync.push"],
  },
  // The crash comes after the call's choice and first note reached SQLite. Nothing of them stays, and
  // the same call goes through after the restart.
  "a crash in the middle of a call of several commands leaves none of them": {
    seed: 40,
    steps: [
      Simulation.CrashDuringWriteAll.make({
        device: "a",
        courses: ["course-de"],
        notes: 3,
        statement: 20,
      }),
      Simulation.WriteAll.make({ device: "a", courses: ["course-de"], notes: 3 }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '0 {"_tag":"CrashDuringWriteAll","device":"a","courses":["course-de"],"notes":3,"statement":20} crashed before statement 20 of the write, which queued nothing',
      '1 {"_tag":"WriteAll","device":"a","courses":["course-de"],"notes":3} queued #1, #2, #3, #4, #5',
    ],
  },
  // The server ran the choice and took the notes and the pin, and the device never heard. It sends
  // all five again, and dies before the pull that settles them.
  "a call of several commands whose answer was lost goes again, each command once": {
    seed: 41,
    steps: [
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.WriteAll.make({ device: "a", courses: ["course-de"], notes: 3 }),
      Simulation.CrashDuringSync.make({ device: "a", statement: 30 }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '2 {"_tag":"CrashDuringSync","device":"a","statement":30} crashed before statement 30 in a transaction of a round',
      "  a fired dropNextResponse: Sync.push",
    ],
  },
  // The school stops offering the course while a is offline. The server refuses only the choice,
  // the sealed notes and the pin stand.
  "a call of several commands is refused command by command": {
    seed: 42,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.WriteAll.make({ device: "a", courses: ["course-de"], notes: 2 }),
      Simulation.Offer.make({ course: "course-de", offered: false }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ["settled a idle, refused #1 Planner.NotOffered"],
  },
  // b sets the profile offline while a newer build writes it. Back online, b holds the newer row
  // unopened, so its write is refused instead of replacing what it never read.
  "an older build never writes over a row a newer build wrote": {
    seed: 8,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Name.make({ device: "b" }),
      Simulation.NewerFormat.make({ account: "lena" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: [
      '6 {"_tag":"NewerFormat","account":"lena"} wrote v3',
      "settled b idle, refused #1 SyncClient.Unreadable",
    ],
  },
  // b, locked and offline, sets the profile a set meanwhile. Back online it can't read a's row, so
  // it refuses its own write and sends it without rows. Unlocking while that answer is on its way
  // opens a's row, and b must still show a's name, not its refused one.
  "a write refused while locked stays refused when an unlock opens the row": {
    seed: 13,
    steps: [
      Simulation.Lock.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Name.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Name.make({ device: "b" }),
      Simulation.Latency.make({ device: "b", millis: 2_000 }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Wait.make({ millis: 6_000 }),
      Simulation.Unlock.make({ device: "b" }),
    ],
    reaches: ["settled b idle, refused #1 SyncClient.Unreadable"],
    timed: true,
  },
  // As above, but b's unpin finds nothing it can open and goes out without rows, not refused.
  // Unlocking opens a's pin, which b must still show while the empty unpin settles.
  "a delete that went out without rows hides nothing an unlock opens": {
    seed: 14,
    steps: [
      Simulation.Lock.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Pin.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Pin.make({ device: "b", course: "course-ma" }),
      Simulation.Unpin.make({ device: "b", course: "course-ma" }),
      Simulation.Latency.make({ device: "b", millis: 2_000 }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Wait.make({ millis: 6_000 }),
      Simulation.Unlock.make({ device: "b" }),
    ],
    reaches: ["settled b idle, refused #1 SyncClient.Unreadable"],
    timed: true,
  },
  // b pins the course offline after a did. Its pin meets a's row only when it comes back, as a
  // `Stale` push and a replay that the device itself refuses.
  "two devices pin one course offline under its one id": {
    seed: 9,
    steps: [
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Pin.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Pin.make({ device: "b", course: "course-ma" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ["settled b idle, refused #1 Tx.RowExists"],
  },
  // b toggles the note offline on the version a renamed since. Its Seal names that version, so the
  // server answers `Stale`, and the toggle goes out again on a's rename rather than over it.
  "an edit on a version another device replaced goes out again on the newer one": {
    seed: 29,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Toggle.make({ device: "b", pick: 0, done: true }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // a's choice commits while LISTEN reconnects, so its poke reaches nobody. b sits idle and catches
  // up only because the server, listening again, tells every device that pokes were missed.
  "a poke lost while LISTEN reconnects still reaches an idle device": {
    seed: 30,
    steps: [
      Simulation.Sync.make({ device: "b" }),
      Simulation.LoseListen.make({}),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['1 {"_tag":"LoseListen"} lost LISTEN'],
  },
  // Copies of a's pushes arrive after the commands in them settled, and the server answers them
  // from its records rather than running them again.
  "late copies of answered pushes change nothing": {
    seed: 31,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.LateDuplicate.make({ device: "a", back: 2 }),
      Simulation.LateDuplicate.make({ device: "a", back: 1 }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '6 {"_tag":"LateDuplicate","device":"a","back":2} sent push request 4 again',
      '7 {"_tag":"LateDuplicate","device":"a","back":1} sent push request 10 again',
    ],
  },
  // a's session ends as the push of its note arrives. The note waits, and goes once a signs in again.
  "a session that ends mid-push keeps the outbox for the next sign-in": {
    seed: 32,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.EndSession.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.SignIn.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      "  a session ended as push request 7 arrived",
      '5 {"_tag":"SignIn","device":"a"} signed in',
    ],
  },
  // a renews the root key while b holds a note offline under the old key epoch. Back online, b can't
  // seal it until it unlocks with the new key, and then reads a's rename under the new epoch too.
  "a renewal reaches a device that was offline once it unlocks": {
    seed: 33,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Add.make({ device: "b", course: "course-de" }),
      Simulation.Renew.make({ device: "a" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Unlock.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: [
      '6 {"_tag":"Renew","device":"a"} renewed to generation 1',
      '10 {"_tag":"Sync","device":"b"} busy',
      '12 {"_tag":"Sync","device":"b"} idle',
    ],
  },
  // b renews before the notebook has a key, and a restore of the server takes the renewal back. a
  // opens the notebook meanwhile under generation 0, which b can't open. b sends its renewal again,
  // which leaves the notebook without a box of the new generation, so a renews once more.
  "a renewal a restore took back is sent again, and renewed once more": {
    seed: 36,
    steps: [
      Simulation.Renew.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
      Simulation.Pin.make({ device: "a", course: "course-bio" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: [
      "reconcile b sent 1 renewals again: taken, a renewal is due, keys missing, no renewal",
      "reconcile a unlocked, no fresh sign-in after a restore, no renewal, confirmed: renewed to generation 2",
    ],
  },
  // The notebook has a key when b renews, and a restore takes the renewal back. b holds the key of
  // epoch 1, which the restored server doesn't list, so its pin waits until it sends the renewal
  // again with its box.
  "a renewal a restore took back is sent again with its box": {
    seed: 37,
    steps: [
      Simulation.Pin.make({ device: "a", course: "course-bio" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerBackup.make({}),
      Simulation.Renew.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
      Simulation.Pin.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Pin.make({ device: "b", course: "course-ma" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ["reconcile b sent 1 renewals again: taken"],
  },
  // As below, but b holds its own renewal's box when the restore takes it back, and reconnects slowly
  // after a renewed. Cut off while its snapshot is due, b still lists that box from before, which
  // counts for nothing until the snapshot sends it again.
  "a key whose box a restore took back seals nothing while the snapshot is due": {
    seed: 38,
    steps: snapshotDue(12),
    reaches: [
      '24 {"_tag":"Offline","device":"b","offline":true} offline, waiting for the snapshot of notebook-lena, school-1',
      "settled b busy, pins a record the server's chain lacks (fork)",
    ],
    timed: true,
  },
  // Cut off sooner, b seals its pin before it learns of the restore. The restored server refuses the
  // push and holds nothing under its id, so b seals the pin again rather than sending those bytes.
  "a write sealed before the device saw a restore seals again": {
    seed: 38,
    steps: snapshotDue(6),
    reaches: [
      '18 {"_tag":"Offline","device":"b","offline":true} offline',
      "settled b busy, pins a record the server's chain lacks (fork)",
    ],
    timed: true,
  },
  // A restore to before the notebook's first entry takes back its key epochs as well as b's renewal.
  // b holds epoch 1 and seals nothing below it, so its pin waits until the renewal b sends again
  // opens that epoch in the notebook, which lists none.
  "a renewal sent again opens a notebook the restore left without a key": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "b", course: "course-bio" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
    ],
    reaches: ["reconcile b sent 1 renewals again: taken", "settled b idle"],
  },
  // As above with two renewals, while a, which saw neither, opens the notebook again at epoch 0. Its
  // renewal opens epoch 1 only, and b holds epoch 2, so a renews once more.
  "a renewal stays due until the notebook reaches the epoch a device holds": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "b", course: "course-bio" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
      Simulation.Pin.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      "reconcile b sent 2 renewals again: taken, a renewal is due, taken, a renewal is due, keys missing, no renewal",
      "settled b idle",
    ],
  },
  // As above, but the server is restored again once a renewed: a sends all three renewals again, and
  // its own opens epoch 1. b still holds epoch 2, so a renewal stays due.
  "a renewal stays due after a second restore": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "b", course: "course-bio" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
      Simulation.Pin.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Reconcile.make({ device: "b" }),
      Simulation.Reconcile.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
    ],
    reaches: ["settled b idle"],
    timed: true,
  },
  // a's first pin opens the notebook's epoch 0 under the account's first key, and b renews that key
  // before the push commits. The server holds the account for the push, so the renewal waits, finds
  // a sealed notebook its boxes don't cover, and b renews again. Without the lock nobody seals the
  // epoch-0 key to the new root key, and b never opens the pin (soak of 13.12.).
  "a renewal waits for a push under way": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "a", course: "course-bio" }),
      Simulation.RenewDuringPush.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
    ],
  },
  // b renews, and a restore of the server takes the renewal back. a renews on the restored chain,
  // which opens epoch 1 again with another key. b still holds its own epoch-1 key, whose box the
  // server no longer lists, and must not seal its pin under it: a could never open the pin.
  "a key whose box a restore took back seals nothing": {
    seed: 38,
    steps: forked,
    reaches: [
      "unlock b failed E2ee.Untrusted",
      "settled b busy, pins a record the server's chain lacks (fork)",
    ],
  },
  // As above, then the student connects b again: b takes the server's chain and keeps its pin
  // waiting until the renewal it reviews, which a opens.
  "a device that refuses the server's chain rejoins it and renews after the review": {
    seed: 38,
    steps: [
      ...forked,
      Simulation.Rejoin.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Renew.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '12 {"_tag":"Rejoin","device":"b"} rejoined the server\'s chain',
      '13 {"_tag":"Sync","device":"b"} busy',
      '14 {"_tag":"Renew","device":"b"} renewed to generation 2',
      '15 {"_tag":"Sync","device":"b"} idle',
      "settled b idle",
    ],
  },
  // The log forgets b's pin, b rejoins, and a restore of the server brings the pin's entry back. b
  // sealed it long before, and what b writes from now on still waits for the review.
  "an entry a restore brings back wasn't sealed while the device waits for the review": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "b", course: "course-bio" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerBackup.make({}),
      Simulation.Forget.make({}),
      Simulation.Rejoin.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
      Simulation.Pin.make({ device: "b", course: "course-de" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['7 {"_tag":"Sync","device":"b"} busy', "settled b idle"],
  },
  // a renews, then its backup from before comes back: the keychain keeps the new root key, but the
  // database the generation before. a counts as holding the newest key only once it unlocks again.
  "a phone restored from before its own renewal unlocks again": {
    seed: 38,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Renew.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['4 {"_tag":"Renew","device":"a"} renewed to generation 1', "unlock a unlocked"],
  },
  // Both rename one note, b offline. b's rename runs again on a's and replaces a title nobody saw
  // there.
  "a title replaced unseen stays on the device that replaced it": {
    seed: 2,
    steps: [...apart, Simulation.Rename.make({ device: "b", pick: 0 }), ...together],
    reaches: ["settled a idle", "settled b idle, keeps title"],
  },
  // Both sign one note. a's signature came first and stays, so b's own never leaves the phone.
  "a signature the note had no room for stays on its device": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Sign.make({ device: "a", pick: 0 }),
      Simulation.Sign.make({ device: "b", pick: 0 }),
      ...together,
    ],
    reaches: ["settled a idle", "settled b idle, keeps signed"],
  },
  // b deletes the note a renames, and takes it back: it returns on a, which pulled the deletion.
  "a note deleted unseen comes back on every device": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Remove.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.Sync.make({ device: "a" }),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
    ],
    reaches: [
      '11 {"_tag":"TakeBack","device":"b"} queued #2',
      '14 {"_tag":"Rename","device":"a","pick":0} queued #4',
      "settled b idle",
    ],
  },
  // a puts a photo on the note that b deletes offline. Its text stays the same, so the photo is all
  // that is lost. b takes the note back, and a's photo is on both devices again.
  "a photo on a note deleted unseen comes back with it": {
    seed: 2,
    steps: [
      ...held,
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Remove.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Detach.make({ device: "a", pick: 0 }),
    ],
    reaches: [
      '10 {"_tag":"TakeBack","device":"b"} queued #2',
      '13 {"_tag":"Detach","device":"a","pick":0} queued #4',
      "settled b idle",
    ],
  },
  // b's photo runs again on a's new title and goes through. Its backup from before sends it once more,
  // as a command the server doesn't know in that form.
  "a photo a restored phone sends again is on its note once": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Attach.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Restore.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // The same, but the server has deleted the photo by the time b takes the note back. b loaded it for
  // its card before, and sends it along.
  "a note taken back after the server deleted its photo brings it along": {
    seed: 2,
    steps: [
      ...held,
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Remove.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.Sync.make({ device: "a" }),
      Simulation.Collect.make({}),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Detach.make({ device: "a", pick: 0 }),
    ],
    reaches: [
      '11 {"_tag":"Collect"} deleted 1 photos, adopted 0',
      '12 {"_tag":"TakeBack","device":"b"} queued #2',
      '15 {"_tag":"Detach","device":"a","pick":0} queued #4',
      "settled b idle",
    ],
  },
  // The bucket doesn't answer while b is online, so b never gets the photo, and the note comes back
  // without it.
  "a note taken back after its photo is gone comes back without it": {
    seed: 2,
    steps: [
      ...held,
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Remove.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Bucket.make({ down: true }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Bucket.make({ down: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Collect.make({}),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Detach.make({ device: "a", pick: 0 }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
    ],
    reaches: [
      '14 {"_tag":"Collect"} deleted 1 photos, adopted 0',
      '15 {"_tag":"TakeBack","device":"b"} queued #2',
      '19 {"_tag":"Detach","device":"a","pick":0} no photo',
      '20 {"_tag":"Rename","device":"a","pick":0} queued #4',
      "settled b idle",
    ],
  },
  // Both hold a card of one note: b a title of a's, a the whole note, which it deleted unseen. a
  // takes its card back offline. b's brought the note back first, and has a photo on it since.
  "a note taken back on both devices keeps the photo added in between": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Rename.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Sign.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Remove.make({ device: "a", pick: 0 }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.TakeBack.make({ device: "a" }),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Attach.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ["settled b idle"],
  },
  // As above, and the title a's restore had no room for stands on a card of its own. Then a renames
  // over another title of b's, whose card takes that one's place.
  "a title taken back with its note gives way to a newer one": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Rename.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sign.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Remove.make({ device: "a", pick: 0 }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.TakeBack.make({ device: "a" }),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
  },
  // b takes a's title back offline, while a renames again: the second title is as unseen.
  "a value taken back over a newer one keeps the newer one": {
    seed: 2,
    steps: [
      ...apart,
      Simulation.Rename.make({ device: "b", pick: 0 }),
      ...together,
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.TakeBack.make({ device: "b" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      ...together,
    ],
    reaches: ["settled b idle, keeps title"],
  },
  // b deletes what it saw, though a ticked it off meanwhile. Nothing a student wrote is lost.
  "a note deleted as it was seen leaves nothing behind": {
    seed: 2,
    steps: [
      ...held,
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Toggle.make({ device: "a", pick: 0, done: true }),
      Simulation.Remove.make({ device: "b", pick: 0 }),
      ...together,
    ],
    reaches: ["settled a idle", "settled b idle"],
  },
  // b signs out and writes a note meanwhile. The note waits for the next sign-in.
  "a note written signed out goes once the device signs in again": {
    seed: 35,
    steps: [
      Simulation.Choose.make({ device: "b", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.SignOut.make({ device: "b" }),
      Simulation.Add.make({ device: "b", course: "course-de" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.SignIn.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['4 {"_tag":"Sync","device":"b"} busy', '6 {"_tag":"Sync","device":"b"} idle'],
  },
  // b unpins what a pinned, while a unpins it offline too and pins it again. a's unpin finds nothing
  // left to delete and goes out empty, and its pin brings the deleted id back.
  "a pin deleted on two devices comes back from one": {
    seed: 10,
    steps: [
      Simulation.Pin.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Unpin.make({ device: "b", course: "course-de" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Unpin.make({ device: "a", course: "course-de" }),
      Simulation.Pin.make({ device: "a", course: "course-de" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    // a's pin comes back unrefused only if b's unpin deleted the row on the server.
    reaches: ["settled a idle", "settled b idle"],
  },
  // A row under the id the profile holds, as a single-row table might write it. b refuses it itself,
  // so nothing reaches the server.
  "a pin under the profile's id is refused on the device": {
    seed: 11,
    steps: [
      Simulation.Name.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Misplace.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['3 {"_tag":"Misplace","device":"b"} filed local:pin.misplace:course-ma'],
  },
  // The server applied the note, but its answer was lost, and a stayed away while the log forgot
  // it. Sent again, it shows no refusal, and the server doesn't run it twice.
  "a push whose answer was lost is neither refused nor run twice after the server forgot it": {
    seed: 12,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Wait.make({ millis: 1_000 }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Forget.make({}),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      "  a fired dropNextResponse: Sync.push",
      '6 {"_tag":"Forget"} forgot 2 commands, a waits for #2',
      "settled a idle",
    ],
  },
  // The restored phone is a command behind the server's counter, though the log forgot it. Its
  // first pull says so, and it may take a new client id, as after any restore.
  "a phone restored behind ids the server forgot may take a new client id": {
    seed: 16,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['5 {"_tag":"Forget"} forgot 2 commands'],
  },
  // A phone restored from a backup chooses again under the id of a choice the server applied and
  // then forgot (outcome-unknown S16). The new choice was made after every forgotten answer, so it
  // goes again under a new client id instead of counting as the old one.
  "a restored phone's choice under a forgotten id goes again under a new client id": {
    seed: 15,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '5 {"_tag":"Forget"} forgot 2 commands',
      '7 {"_tag":"Choose","device":"a","courses":["course-bio"]} queued #2',
      "settled a idle",
    ],
  },
  // The same with an encrypted edit, which the server reads only as a Seal: the restored phone's
  // toggle reuses the id of the rename the old copy sent.
  "a restored phone's sealed edit under a forgotten id goes again under a new client id": {
    seed: 17,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Toggle.make({ device: "a", pick: 0, done: true }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      '7 {"_tag":"Forget"} forgot 3 commands',
      '9 {"_tag":"Toggle","device":"a","pick":0,"done":true} queued #3',
      "settled a idle",
    ],
  },
  // The school withdraws the course while a is offline with its choice. The server refuses it, the
  // answer is lost, and a stays away until the log forgot the refusal. Back, a shows the choice as
  // not taken rather than as applied.
  "a refusal the device never picked up shows as not taken after the server forgot it": {
    seed: 18,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Offer.make({ course: "course-ma", offered: false }),
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Wait.make({ millis: 1_000 }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Forget.make({}),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      "  a fired dropNextResponse: Sync.push",
      '7 {"_tag":"Forget"} forgot 1 commands, a waits for #1',
      "settled a idle, refused #1 SyncClient.OutcomeUnknown",
    ],
  },
  // The server applied a's rename, but the answer was lost and a stayed away. Meanwhile b renamed
  // the note again. Back after the log forgot, a can't tell whether its rename ran, and sending it
  // again would replace b's, so it shows as not taken and everyone keeps b's title.
  "a lost answer shows as not taken when another device changed the row since": {
    seed: 19,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Wait.make({ millis: 1_000 }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Forget.make({}),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: [
      "  a fired dropNextResponse: Sync.push",
      "settled a idle, refused #3 SyncClient.OutcomeUnknown",
    ],
  },
  // a's choice and note waited when the phone was backed up, and the old copy sent them. The
  // restored phone sends them again after the log forgot them: they were made before, so their
  // rows decide, and the rows hold both, so neither runs a second time.
  "a restored phone's waiting commands that the old copy sent are decided by their rows": {
    seed: 20,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['8 {"_tag":"Forget"} forgot 3 commands', "settled a idle"],
  },
  // The old copy's #2 is forgotten, its #3 is not. The restored phone's #2 and #3 are both new, and
  // the server's record of #3 is the old copy's, so neither counts as applied: both go again.
  "a restored phone's commands past the forgotten ids go again too": {
    seed: 22,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['5 {"_tag":"Forget"} forgot 2 commands', "settled a idle"],
  },
  // The note waited when the phone was backed up, and the old copy sent it and, after the log forgot
  // it, its own #3. The restored phone's note counts as applied by its rows, and its own #3, a
  // different choice, goes again for the server to compare: another command, so a new client id.
  "a restored phone's command past an old forgotten id goes again for the server to check": {
    seed: 24,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Choose.make({ device: "a", courses: ["course-ma", "course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio", "course-de"] }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['7 {"_tag":"Forget"} forgot 2 commands', "settled a idle"],
  },
  // The note's rename waited when the phone was backed up. The old copy sent it and one more
  // command, so the server counts more than the restored phone made, and b renamed the note since.
  // The rename was made before the server forgot it, so its rows decide: not taken, never run twice.
  "a restored phone behind the server's counter decides its forgotten command by its rows": {
    seed: 23,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Rename.make({ device: "a", pick: 0 }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma", "course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ["settled a idle, refused #3 SyncClient.OutcomeUnknown"],
  },
  // The restored phone's choice goes again, as above, but the phone dies after its outbox settled
  // and before the choice moved to a new client id. The transaction rolls back, and the next round
  // decides again.
  "a phone that dies while it decides a forgotten id decides again after the restart": {
    seed: 21,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
      Simulation.CrashDuringSync.make({ device: "a", statement: 32 }),
    ],
    reaches: [
      '8 {"_tag":"CrashDuringSync","device":"a","statement":32} crashed before statement 32 in a transaction of a round',
    ],
  },
  // b renamed the note after the server's backup, and a toggled it offline on b's version. The
  // restore takes the notebook back a version, and b's rename, sent again, takes that number once
  // more. a's toggle must wait for the snapshot instead of naming the version it saw before.
  "after a restore of the server, an edit made on a row from before waits for the row's snapshot": {
    seed: 25,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerBackup.make({}),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Toggle.make({ device: "a", pick: 0, done: true }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['13 {"_tag":"Sync","device":"a"} idle'],
  },
  // No device writes. The restore takes back a change of the school's plan that every device has
  // seen, and the next import's change takes its version number. c comes back after that.
  "after a restore of the server, a device that only reads gets the plan's next change": {
    seed: 3,
    steps: [
      Simulation.ServerBackup.make({}),
      Simulation.Offer.make({ course: "course-ma", offered: false }),
      Simulation.Sync.make({ device: "c" }),
      Simulation.Offline.make({ device: "c", offline: true }),
      Simulation.ServerRestore.make({}),
      Simulation.Offer.make({ course: "course-bio", offered: false }),
      Simulation.Offline.make({ device: "c", offline: false }),
      Simulation.Sync.make({ device: "c" }),
    ],
    reaches: ['7 {"_tag":"Sync","device":"c"} idle'],
  },
  // b, a tablet, first wrote after the backup, as one that signed in since then, so the restored
  // server doesn't know its client id.
  // a's entries, made offline, take the version numbers of b's before b comes back.
  "after a restore of the server, a tablet's first entries go again": {
    seed: 1,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerBackup.make({}),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Pin.make({ device: "a", course: "course-ma" }),
      Simulation.Add.make({ device: "b", course: "course-de" }),
      Simulation.Pin.make({ device: "b", course: "course-de" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.ServerRestore.make({}),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['16 {"_tag":"Sync","device":"b"} idle'],
  },
  // b renamed a's entry after the backup, and again offline. a marked it done offline, which takes
  // the version number b's second rename names. b must not write over it unseen.
  "after a restore of the server, a tablet's edit keeps what the phone marked done": {
    seed: 4,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerBackup.make({}),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Toggle.make({ device: "a", pick: 0, done: true }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.ServerRestore.make({}),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['15 {"_tag":"Sync","device":"b"} idle'],
  },
  // The phone's choice waited when it was backed up, and the old copy sent it and one more. The
  // restored phone sends it again: the server answers it applied, and counts more commands than the
  // phone made. The choice settles, and only what is left moves to a new client id.
  "a restored phone's command the server confirmed settles instead of going again": {
    seed: 26,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ["settled a idle"],
  },
  // As above, but the restored phone chose again offline, under the id of the old copy's second
  // choice. The server refuses the batch for that one; the first, which it holds as sent, settles,
  // and only the new choice moves to a new client id.
  "a restored phone's confirmed command settles though the next one reuses an id of the old copy": {
    seed: 28,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['9 {"_tag":"Choose","device":"a","courses":["course-bio"]} queued #2'],
  },
  // The restored phone writes the notebook's first note locked, under the id of the old copy's
  // second choice. Its push sends nothing, so its pull must not settle the note by the server's
  // count: the note waits for the unlock, and then moves to a new client id.
  "a locked restored phone's note under an id of the old copy waits for a push to compare it": {
    seed: 40,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Lock.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Unlock.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
    ],
    reaches: ['7 {"_tag":"Add","device":"a","course":"course-de"} queued #2', "settled a idle"],
  },
  // The restored phone unpins a course it never pinned, which writes nothing, under the id of the
  // old copy's pin, after the log forgot it. Made after every forgotten answer, it can't be the pin,
  // so it goes again under a new client id rather than counting as what the server ran.
  "a restored phone's empty command under a forgotten id goes again under a new client id": {
    seed: 1,
    steps: [
      Simulation.Pin.make({ device: "a", course: "course-bio" }),
      Simulation.Wait.make({ millis: 299_991 }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Forget.make({}),
      Simulation.Unpin.make({ device: "a", course: "course-ma" }),
    ],
    reaches: ['3 {"_tag":"Forget"} forgot 1 commands', "settled a idle"],
  },
  // A forged #1 goes out with b's #2, which the server applies, and the answer is lost. The honest
  // #1 sent again meets the forged one (`ClientUnknown`). #2 settles as applied, and only #1 moves
  // to a new client id, so #2 runs once.
  "a forged command and a lost answer run the next command once": {
    seed: 18,
    steps: [
      Simulation.CrashDuringChoose.make({ device: "b", courses: [], statement: 19 }),
      Simulation.Fault.make({ device: "b", fault: "dropNextResponse" }),
      Simulation.ForgeChoice.make({ device: "b" }),
      Simulation.Choose.make({ device: "b", courses: ["course-ma"] }),
    ],
    reaches: [
      '  b fired forge: RewriteArgs choice.set {"notebook":"notebook-lena","school":"school-1","courses":["course-gone"]} on mutation 1',
      "  b fired dropNextResponse: Sync.push",
    ],
  },
  // As above with a Seal as #2: a's unpin, which the server applies under the old client id.
  "a forged command and a lost answer run a sealed command once": {
    seed: 4,
    steps: [
      Simulation.Fault.make({ device: "a", fault: "dropNextResponse" }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio", "course-de", "course-bio"] }),
      Simulation.ForgeChoice.make({ device: "a" }),
      Simulation.Unpin.make({ device: "a", course: "course-de" }),
    ],
    reaches: [
      '  a fired forge: RewriteArgs choice.set {"notebook":"notebook-lena","school":"school-1","courses":["course-gone"]} on mutation 1',
      "  a fired dropNextResponse: Sync.push",
    ],
  },
  // c's #1 reached the server before the crash. Sent again, the push arrives forged
  // (`ClientUnknown`), and c sends #1 again rather than moving it to a new client id, where it
  // would run a second time.
  "a command whose resend arrives forged runs once": {
    seed: 17,
    steps: [
      Simulation.Choose.make({ device: "c", courses: [] }),
      Simulation.CrashDuringSync.make({ device: "c", statement: 20 }),
      Simulation.ForgeChoice.make({ device: "c" }),
    ],
    reaches: [
      '  c fired forge: RewriteArgs choice.set {"notebook":"notebook-tom","school":"school-1","courses":["course-gone"]} on mutation 1',
    ],
  },
  // A restore of the server sends a its notebook again over several pages, which the latency spreads
  // over seconds. Cut off after the first, a still shows every note until the last page lands, and
  // an edit made meanwhile waits for it.
  "a snapshot over several pages replaces the space's rows only with its last page": {
    seed: 27,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Latency.make({ device: "a", millis: 1_000 }),
      Simulation.ServerRestore.make({}),
      // Steps of half a second let each answer land before the clock moves on.
      ...Array.from({ length: 14 }, () => Simulation.Wait.make({ millis: 500 })),
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Toggle.make({ device: "a", pick: 0, done: true }),
      Simulation.Toggle.make({ device: "a", pick: 1, done: true }),
      Simulation.Toggle.make({ device: "a", pick: 2, done: true }),
      Simulation.Wait.make({ millis: 10_000 }),
      Simulation.Offline.make({ device: "a", offline: false }),
    ],
    reaches: [
      '22 {"_tag":"Offline","device":"a","offline":true} offline, waiting for the snapshot of notebook-lena',
      '23 {"_tag":"Toggle","device":"a","pick":0,"done":true} queued #5',
      '24 {"_tag":"Toggle","device":"a","pick":1,"done":true} queued #6',
    ],
    timed: true,
  },
  // a comes back from its own backup and takes a new client id once the server holds the old
  // copy's note under the id of its next one. Then the server comes back from a backup taken before
  // the note a added under the old client id, which a must send again.
  "a server restore after a new client id brings back what settled under the old one": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // As above, then a comes back from the same backup again, which holds the note under the old
  // client id. The note went again under that id, so the server counts it and runs it once.
  "a note sent again after a restore runs once when the device's backup comes back again": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // The same with choices, which the server compares by their arguments.
  "a choice sent again after a restore runs once when the device's backup comes back again": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Choose.make({ device: "a", courses: ["course-de"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-bio"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // a's backup before the last one comes back, so a takes a new client id, while the last backup
  // is a newer copy that settled its own note under the old id. a takes the old id back after the
  // server's restore for its own note only, and the copy's note goes again when that copy returns.
  "a device that takes its old client id back leaves the ids after its own to a newer copy": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.RestoreEarlier.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // As above, but a backs up again under its new client id, after a choice there, before the
  // server's restore. Once a's note went again under the old id, its commands of the new id go back
  // to that id at their own ids, so the backup that holds them meets the server's count.
  "a device's commands of its current client id go again under that id after one taken back": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-bio"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.RestoreEarlier.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // As above, but a is locked through the server's restore, so the note it takes the old id back
  // for waits unsealed while a backs up again. Restored later, that backup seals the note again,
  // which the server holds under the old id already: the note alone takes a new id, and the
  // commands after it still go back to the id held before, where the server counts them.
  "a command taken back that meets another under its id leaves the rest to the id held before": {
    seed: 301,
    steps: [
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-ma" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Add.make({ device: "a", course: "course-de" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-ma"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Lock.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-bio"] }),
      Simulation.Backup.make({ device: "a" }),
      Simulation.Unlock.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Choose.make({ device: "a", courses: ["course-de", "course-bio"] }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Restore.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.RestoreEarlier.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.RestoreEarlier.make({ device: "a" }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // Tom has left the school, so his notebook is c's only space, and it holds no rows. c's unpin finds
  // nothing to delete and settles, and a restore of the server takes it back. The unpin waits for
  // the notebook's snapshot, which brings no rows, and must go again once it is whole.
  "a command a restore took back goes again when the snapshot it waited for brings no rows": {
    seed: 7,
    steps: [
      Simulation.Admit.make({ account: "tom", admitted: false }),
      Simulation.Unpin.make({ device: "c", course: "course-de" }),
      Simulation.ServerBackup.make({}),
      Simulation.Sync.make({ device: "c" }),
      Simulation.ServerRestore.make({}),
    ],
    reaches: ['3 {"_tag":"Sync","device":"c"} idle', "settled c idle"],
  },
  // a sends its profile while b's pin holds the id on the server. Over a slow link, a's pull brings
  // the pin on its first page and the school's change on its second, and every quarter second a
  // check reads the screens between them.
  "a page that brings another table's row under a sent write's id shows only one of them": {
    seed: 0,
    steps: [
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Misplace.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offer.make({ course: "course-de", offered: false }),
      Simulation.Name.make({ device: "a" }),
      Simulation.Latency.make({ device: "a", millis: 1_000 }),
      Simulation.Offline.make({ device: "a", offline: false }),
      ...Array.from({ length: 32 }, () => Simulation.Wait.make({ millis: 250 })),
    ],
    reaches: ["settled a idle, refused #1 SyncClient.IdTaken"],
    timed: true,
  },
  // Each phone photographs the board in flight mode, onto the same note.
  "photos taken offline on two devices": {
    seed: 1,
    steps: [
      ...oneNote,
      Simulation.Offline.make({ device: "a", offline: true }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Attach.make({ device: "b", pick: 0 }),
      Simulation.Crash.make({ device: "a" }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Offline.make({ device: "a", offline: false }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
  },
  // The restored server has the photo's object and no upload of it, so a sends both again.
  "a restore of the server takes a photo back": {
    seed: 2,
    steps: [
      ...oneNote,
      Simulation.ServerBackup.make({}),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.ServerRestore.make({}),
    ],
  },
  // The restored server names the photo again, until a sends its removal again.
  "a restore of the server takes a removal back": {
    seed: 3,
    steps: [
      ...oneNote,
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerBackup.make({}),
      Simulation.Detach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Collect.make({}),
    ],
    reaches: ['12 {"_tag":"Collect"} deleted 1 photos, adopted 0'],
  },
  // a sends the photo and its removal again, so it still needs the bytes no row names.
  "a restore of the server takes a photo and its removal back": {
    seed: 5,
    steps: [
      ...oneNote,
      Simulation.ServerBackup.make({}),
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Detach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Crash.make({ device: "a" }),
      Simulation.ServerRestore.make({}),
    ],
    reaches: ["settled a idle"],
  },
  // b holds the key a restore took back, and photographs the board while the bucket is down. The pin
  // behind the photo stays there while b sends its renewal again, and both go once the photo is up.
  "a photo waits for the bucket while a restore takes its key back": {
    seed: 6,
    steps: [
      ...oneNote,
      Simulation.ServerBackup.make({}),
      Simulation.Renew.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Bucket.make({ down: true }),
      Simulation.ServerRestore.make({}),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Attach.make({ device: "b", pick: 0 }),
      Simulation.Pin.make({ device: "b", course: "course-ma" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Reconcile.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Bucket.make({ down: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: [
      '14 {"_tag":"Reconcile","device":"b"} sent 1 renewals again: taken',
      '15 {"_tag":"Sync","device":"b"} busy',
      "settled b idle",
    ],
  },
  // a renews while b's photo waits for the bucket, so b seals the photo's note under the new key.
  "a key is renewed while a photo waits for the bucket": {
    seed: 7,
    steps: [
      ...oneNote,
      Simulation.Bucket.make({ down: true }),
      Simulation.Attach.make({ device: "b", pick: 0 }),
      Simulation.Pin.make({ device: "b", course: "course-ma" }),
      Simulation.Renew.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Unlock.make({ device: "b" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Bucket.make({ down: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['11 {"_tag":"Sync","device":"b"} busy', '13 {"_tag":"Sync","device":"b"} idle'],
  },
  // b is offline while the photo it names in an edit is removed and deleted.
  "an offline edit of a note whose photo was deleted": {
    seed: 4,
    steps: [
      ...oneNote,
      Simulation.Attach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Sync.make({ device: "b" }),
      Simulation.Offline.make({ device: "b", offline: true }),
      Simulation.Rename.make({ device: "b", pick: 0 }),
      Simulation.Detach.make({ device: "a", pick: 0 }),
      Simulation.Sync.make({ device: "a" }),
      Simulation.Collect.make({}),
      Simulation.Offline.make({ device: "b", offline: false }),
      Simulation.Sync.make({ device: "b" }),
    ],
    reaches: ['12 {"_tag":"Collect"} deleted 1 photos, adopted 0'],
  },
} satisfies Record<string, Case>;

/** One small case, a test of its own, so a slow machine times out no other and a failure hides none. */
const runCase = (
  database: "pglite" | "postgres",
  { reaches = [], timed = false, ...workload }: Case,
) =>
  Effect.gen(function* () {
    const { trace, violations } = yield* Simulation.run(workload);

    expect(violations).toStrictEqual([]);

    if (!timed || database === "pglite") {
      expect(trace).toEqual(expect.arrayContaining([...reaches]));
    }
  });

/**
 * No marker in what runs outside every world: the database client and its `LISTEN`, and
 * PostgreSQL 18's own log, where a failed statement's `DETAIL` may quote a value.
 */
const outsideLeaks = Effect.gen(function* () {
  const shared = yield* Recorder.Shared;
  const files = yield* FileSystem.FileSystem;

  const log =
    Postgres18.log === null ? "" : yield* Effect.orDie(files.readFileString(Postgres18.log));

  return [
    ...shared.lines().flatMap((line) => Leaks.find("database client", line, Leaks.stored)),
    ...Leaks.find("postgres log", log, Leaks.stored),
  ];
});

const settings = Config.all({
  runs: Config.Int("SIMULATION_RUNS").pipe(Config.withDefault(10)),
  seed: Config.Int("SIMULATION_SEED").pipe(Config.withDefault(20_261_029)),
  /** The token a failure printed, which runs that failure and its shrinking again. */
  replay: Config.String("SIMULATION_REPLAY").pipe(Config.option),
});

/**
 * A workload takes up to about 3.5 s on a loaded machine, so this fits a nightly run of about 500.
 * Vitest needs it before the test reads `SIMULATION_RUNS`.
 */
const randomTimeout = 1_800_000;

/** What a run did, step by step, and the violations it ended on. */
const report = (seed: number, { trace, violations }: Simulation.Result) =>
  [
    `Seed ${seed}. The steps, and what each did:`,
    ...trace,
    ...violations.map(
      ({ step, invariant, place, detail }) => `step ${step}: ${invariant} at ${place}: ${detail}`,
    ),
  ].join("\n");

/**
 * What a failed check prints: how to replay it, the shrunk workload's run, and the run that failed
 * first. On PostgreSQL 18 a race may not come back, and then only the first run shows it.
 */
const explain = (result: Arbitrary.CheckResult<Simulation.Workload, never>, first: string) =>
  Effect.gen(function* () {
    if (result._tag !== "Falsified") return Arbitrary.formatCheckFailure(result);
    const again = yield* Simulation.run(result.shrunkInput);

    return [
      `Falsified after ${result.runs} workloads and ${result.shrinks} shrinks.`,
      `SIMULATION_REPLAY='${result.replay}' runs it again.`,
      again.violations.length === 0
        ? "The shrunk workload passed when it ran again."
        : `Shrunk and run again. ${report(result.shrunkInput.seed, again)}`,
      `Failed first. ${first}`,
    ].join("\n");
  });

/**
 * Runs `SIMULATION_RUNS` workloads of `arbitrary`, and gives in how many a value was kept for the
 * student, or `None` for a replay.
 */
const random = Effect.fnUntraced(function* (arbitrary: Arbitrary.Arbitrary<Simulation.Workload>) {
  const { runs, seed, replay } = yield* settings;
  let kept = 0;
  // What every workload armed and fired, so a generator that stops reaching faults fails.
  const faults = Simulation.noFaults();
  let first = Option.none<string>();

  const result = yield* Arbitrary.checkEffect<
    Simulation.Workload,
    never,
    SqlClient.SqlClient | Listener.Service
  >(
    arbitrary,
    (workload) =>
      Effect.gen(function* () {
        const result = yield* Simulation.run(workload);

        for (const kind of Simulation.Counted.literals) {
          faults[kind].armed += result.faults[kind].armed;
          faults[kind].fired += result.faults[kind].fired;
        }

        if (
          result.trace.some((line) =>
            /^settled .*, keeps |"TakeBack".* queued|let go note/u.test(line),
          )
        )
          kept += 1;

        if (result.violations.length === 0) return true;

        const failed = report(workload.seed, result);

        // Printed at once, since shrinking may outlast the test's time, and past the test console,
        // which keeps what it gets.
        if (Option.isNone(first)) {
          yield* Effect.provideService(Console.error(failed), Console.Console, globalThis.console);
        }

        first = Option.orElseSome(first, () => failed);

        return false;
      }),
    { runs, seed, replay: Option.getOrUndefined(replay) },
  );

  expect(
    yield* explain(
      result,
      Option.getOrElse(first, () => ""),
    ),
  ).toBeUndefined();

  if (Option.isSome(replay)) return Option.none();

  return Option.some({ runs, faults, kept });
});

const randomWorkloads = Effect.gen(function* () {
  const done = yield* random(Simulation.arbitrary);

  if (Option.isNone(done)) return;
  const { runs, faults } = done.value;
  // A healed device answers again, so every armed drop fires. The others need a push or a second
  // answer close behind, which happens about once in 40 workloads; the tour fires every kind each run.
  expect(faults.dropNextResponse.fired).toBe(faults.dropNextResponse.armed);

  if (runs < 300) return;

  for (const kind of Simulation.Counted.literals) {
    expect(faults[kind].fired, kind).toBeGreaterThan(0);
  }
});

const contestedNotes = Effect.gen(function* () {
  const done = yield* random(Simulation.contested);

  // A generator that no longer takes texts away unseen checks nothing.
  if (Option.exists(done, ({ runs }) => runs >= 10)) {
    expect(Option.getOrThrow(done).kept).toBeGreaterThan(0);
  }
});

describe("Simulation", () => {
  const pglite = Recorder.shared(
    Layer.provideMerge(
      Listener.layer(PgliteClient.PgliteClient, (payload) => payload),
      PgliteClient.layer({}),
    ),
  );

  layer(pglite)("on PGlite", (it) => {
    it.effect("the tour runs the same way every time and keeps every invariant", () =>
      Effect.gen(function* () {
        const first = yield* Simulation.run(tour);
        const second = yield* Simulation.run(tour);

        expect(first.violations).toStrictEqual([]);

        for (const kind of Simulation.Counted.literals) {
          expect(first.faults[kind].fired, kind).toBeGreaterThan(0);
        }

        expect(second.trace).toStrictEqual(first.trace);
        expect(second.frames).toStrictEqual(first.frames);
        expect(second.lines).toStrictEqual(first.lines);
      }),
    );

    it.effect.each(Object.entries<Case>(cases))(
      "the small case %s keeps every invariant",
      ([, each]) => runCase("pglite", each),
    );

    it.effect("random workloads keep every invariant", () => randomWorkloads, randomTimeout);

    it.effect("contested notes keep every invariant", () => contestedNotes, randomTimeout);

    it.effect("nothing outside the worlds saw a marker", () =>
      Effect.gen(function* () {
        expect(yield* outsideLeaks).toStrictEqual([]);
      }).pipe(Effect.provide(NodeFileSystem.layer)),
    );
  });

  describe.skipIf(Postgres18.socket === null)("on PostgreSQL 18", () => {
    const postgres = Recorder.shared(
      Layer.provideMerge(
        Listener.layer(PgClient.PgClient, (notification) => notification.payload),
        Postgres18.database(Postgres18.socket ?? ""),
      ),
    );

    layer(postgres)("", (it) => {
      it.effect("the tour keeps every invariant", () =>
        Effect.gen(function* () {
          expect((yield* Simulation.run(tour)).violations).toStrictEqual([]);
        }),
      );

      it.effect.each(Object.entries<Case>(cases))(
        "the small case %s keeps every invariant",
        ([, each]) => runCase("postgres", each),
      );

      it.effect("random workloads keep every invariant", () => randomWorkloads, randomTimeout);

      it.effect("contested notes keep every invariant", () => contestedNotes, randomTimeout);

      it.effect("nothing outside the worlds saw a marker", () =>
        Effect.gen(function* () {
          expect(yield* outsideLeaks).toStrictEqual([]);
        }).pipe(Effect.provide(NodeFileSystem.layer)),
      );
    });
  });
});
