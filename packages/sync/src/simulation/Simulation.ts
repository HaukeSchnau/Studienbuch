/**
 * The seeded simulation: steps on a fresh world, invariants after each, then rest and its own
 * invariants. On PGlite a workload sends the same frames and logs the same lines on every run. On
 * PostgreSQL 18 it does the same things, but concurrent answers may arrive in another order.
 */
import { CryptoSuite, SealedRow } from "@stu/e2ee";
import * as Arbitrary from "effect/Arbitrary";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { Outbox } from "../client/Outbox.ts";
import { Replaced } from "../client/Replaced.ts";
import { SyncClient } from "../client/SyncClient.ts";
import { Attachments } from "../definition/Attachments.ts";
import type { Sync as Definition } from "../definition/Sync.ts";
import { Faults } from "../lab/Faults.ts";
import { Blobs } from "../server/Blobs.ts";
import { Compaction } from "../server/Compaction.ts";
import type { Listener } from "../server/Listener.ts";
import { Pokes } from "../server/Pokes.ts";
import { Spaces } from "../server/Spaces.ts";
import { SyncEpoch } from "../server/SyncEpoch.ts";
import { SyncWriter } from "../server/SyncWriter.ts";
import { MemoryBucket } from "../testing/MemoryBucket.ts";
import { Invariants } from "./Invariants.ts";
import { Leaks } from "./Leaks.ts";
import { Model } from "./Model.ts";
import { Network } from "./Network.ts";
import { Planner } from "./Planner.ts";
import { Unseen } from "./Unseen.ts";
import { World } from "./World.ts";

export * as Simulation from "./Simulation.ts";

const Device = Schema.Literals(World.deviceIds);

const Course = Schema.Literals([...World.offered, World.unknownCourse]);

/** Which of the device's notes, by position in id order, wrapping around. */
const Pick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }));

/** Which SQL statement from now a crash comes before, counting from 1. */
const Statement = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }));

export const Add = Schema.TaggedStruct("Add", { device: Device, course: Course });

/** A note step on a device without notes does nothing. */
export const Rename = Schema.TaggedStruct("Rename", { device: Device, pick: Pick });

export const Toggle = Schema.TaggedStruct("Toggle", {
  device: Device,
  pick: Pick,
  done: Schema.Boolean,
});

export const Sign = Schema.TaggedStruct("Sign", { device: Device, pick: Pick });

export const Remove = Schema.TaggedStruct("Remove", { device: Device, pick: Pick });

/** Puts a new photo on the device's `pick`th note. */
export const Attach = Schema.TaggedStruct("Attach", { device: Device, pick: Pick });

/** Takes the first photo off the device's `pick`th note. */
export const Detach = Schema.TaggedStruct("Detach", { device: Device, pick: Pick });

/** The student takes back the oldest value a replay on the device took away unseen. */
export const TakeBack = Schema.TaggedStruct("TakeBack", { device: Device });

/** The student lets that value go. */
export const LetGo = Schema.TaggedStruct("LetGo", { device: Device });

export const Choose = Schema.TaggedStruct("Choose", {
  device: Device,
  courses: Schema.Array(Course).check(Schema.isMaxLength(3)),
});

/** One round of push and pull, as the engine runs after a connect or a poke. */
export const Sync = Schema.TaggedStruct("Sync", { device: Device });

/**
 * The app comes to the front, which runs a round, time passes as in `Sync`, and the engine crashes
 * before its `statement`th SQL statement. That can be inside any of its transactions. Without that
 * many statements, it crashes once the time is up.
 */
export const CrashDuringSync = Schema.TaggedStruct("CrashDuringSync", {
  device: Device,
  statement: Statement(40),
});

/** The engine stops between two steps. */
export const Crash = Schema.TaggedStruct("Crash", { device: Device });

/** The engine crashes before its `statement`th SQL statement after it started to write a command. */
export const CrashDuringChoose = Schema.TaggedStruct("CrashDuringChoose", {
  device: Device,
  courses: Schema.Array(Course).check(Schema.isMaxLength(3)),
  statement: Statement(20),
});

/**
 * The engine crashes right before its write's command enters the outbox. In one transaction with
 * the write, that leaves nothing; a write split in two would leave its rows without a command.
 */
export const CrashBeforeQueue = Schema.TaggedStruct("CrashBeforeQueue", {
  device: Device,
  courses: Schema.Array(Course).check(Schema.isMaxLength(3)),
});

/** What a `WriteAll` writes: the courses it chooses, and how many notes it adds to the first. */
const Written = {
  device: Device,
  courses: Schema.NonEmptyArray(Course).check(Schema.isMaxLength(2)),
  notes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
};

/**
 * One `mutateAll` with a readable command and sealed ones that build on it: the device chooses
 * courses, adds notes to the first and pins it. When one of them fails, none is queued.
 */
export const WriteAll = Schema.TaggedStruct("WriteAll", Written);

/** The engine crashes before its `statement`th SQL statement after it started a `WriteAll`. */
export const CrashDuringWriteAll = Schema.TaggedStruct("CrashDuringWriteAll", {
  ...Written,
  statement: Statement(40),
});

export const Offline = Schema.TaggedStruct("Offline", { device: Device, offline: Schema.Boolean });

const oneShots = ["dropNextResponse", "duplicateNextPush", "reorderNext"] as const;

export const Fault = Schema.TaggedStruct("Fault", {
  device: Device,
  fault: Schema.Literals(oneShots),
});

export const Latency = Schema.TaggedStruct("Latency", {
  device: Device,
  millis: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_000 })),
});

/** The network drops every connection of the device, which the server sees as 1006. */
export const Sever = Schema.TaggedStruct("Sever", { device: Device });

/** The device's next `choice.set` names a course the school doesn't offer, past its own check. */
export const ForgeChoice = Schema.TaggedStruct("ForgeChoice", { device: Device });

/**
 * The device's next `choice.set` becomes a command the server can't read, carrying a forged
 * marker: one whose mutator doesn't exist, or whose arguments don't decode. The server must refuse
 * it and store and log nothing of it.
 */
export const ForgeUnreadable = Schema.TaggedStruct("ForgeUnreadable", {
  device: Device,
  unknownMutator: Schema.Boolean,
});

/** The server stops or starts offering a course, as an import would. */
export const Offer = Schema.TaggedStruct("Offer", {
  course: Schema.Literals(World.offered),
  offered: Schema.Boolean,
});

/**
 * The school changes an offer while every device pulls: the import holds `sync_row` until a pull
 * waits for it, so its commit lands between that pull's first and last statement. PGlite has one
 * connection, which a pull would wait for instead, so there it is a plain `Offer`.
 */
export const OfferDuringPulls = Schema.TaggedStruct("OfferDuringPulls", {
  course: Schema.Literals(World.offered),
  offered: Schema.Boolean,
});

/** The user dismisses the device's oldest refusal. */
export const Dismiss = Schema.TaggedStruct("Dismiss", { device: Device });

/** The student leaves the school, losing its courses, or is admitted again. */
export const Admit = Schema.TaggedStruct("Admit", {
  account: Schema.Literals(World.accountIds),
  admitted: Schema.Boolean,
});

/** The device's database is copied, as a phone's nightly backup is. */
export const Backup = Schema.TaggedStruct("Backup", { device: Device });

/**
 * The device's last backup comes back in place of its database, as when a phone is restored. It
 * may then make commands under mutation ids the server already used. Every device has a backup
 * from right after its first sync.
 */
export const Restore = Schema.TaggedStruct("Restore", { device: Device });

/**
 * The backup before the device's last one comes back in place of its database, as an older copy of
 * it does while a newer one lives on. Random workloads leave it out; fixed cases use it.
 */
export const RestoreEarlier = Schema.TaggedStruct("RestoreEarlier", { device: Device });

/**
 * 91 days pass without a timer firing, and the server's daily compaction runs: the command log
 * forgets every entry answered 90 days before or earlier.
 */
export const Forget = Schema.TaggedStruct("Forget", {});

/**
 * One day more than `Blobs.keptDays` passes, and the server's daily cleanup deletes every photo no row
 * named by then. The nightly backups went on, so the last one is from just before it.
 */
export const Collect = Schema.TaggedStruct("Collect", {});

/** The photos' bucket stops answering the server, or answers again. */
export const Bucket = Schema.TaggedStruct("Bucket", { down: Schema.Boolean });

/** The server's database is copied, as its nightly backup is. The world starts with one. */
export const ServerBackup = Schema.TaggedStruct("ServerBackup", {});

/**
 * The server's last backup comes back in place of its database under a new restore epoch, and the
 * server restarts on it (ADR 0021). Space versions and last mutation ids go back, so new writes
 * reuse numbers that devices already hold.
 */
export const ServerRestore = Schema.TaggedStruct("ServerRestore", {});

/** Time passes. Waiting no time is the padding that shrinking puts in place of a step. */
export const Wait = Schema.TaggedStruct("Wait", {
  millis: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300_000 })),
});

/** The step that does nothing and that the trace leaves out. */
export const padding = Wait.make({ millis: 0 });

const isPadding = (step: Step) => step._tag === "Wait" && step.millis === 0;

/**
 * The device restarts without the account's root key, as after a start with the keychain locked:
 * it holds back the notes it can't seal yet, and parks what it can't open, until `Unlock`.
 */
export const Lock = Schema.TaggedStruct("Lock", { device: Device });

/** The device gets the account's keys, as from a passkey or the Notfallkarte. */
export const Unlock = Schema.TaggedStruct("Unlock", { device: Device });

/** The device sets the notebook's profile, which every device writes under one id. */
export const Name = Schema.TaggedStruct("Name", { device: Device });

/**
 * Another device of the account, on a build one row format ahead, writes the notebook's profile:
 * every device here holds it unopened, and must not write over it. Nothing happens to a notebook
 * without a key epoch yet.
 */
export const NewerFormat = Schema.TaggedStruct("NewerFormat", {
  account: Schema.Literals(World.accountIds),
});

/** The device pins a course, under the one id every device pins that course under. */
export const Pin = Schema.TaggedStruct("Pin", {
  device: Device,
  course: Schema.Literals(World.offered),
});

export const Unpin = Schema.TaggedStruct("Unpin", {
  device: Device,
  course: Schema.Literals(World.offered),
});

/**
 * The device pins a course under the notebook's id, which the profile holds. The device refuses the
 * write once the profile is in its view (`Refusal.IdTaken`).
 */
export const Misplace = Schema.TaggedStruct("Misplace", { device: Device });

/**
 * The device renews the account's root key, as after removing another device with a fresh sign-in:
 * the next key epoch of each sealed space opens on the server, sealed to the new key. The account's
 * other devices read what goes out under it only once they unlock again. It is the one renewal the
 * server takes in the 35 days after a restore before a device sent the account's renewals again.
 */
export const Renew = Schema.TaggedStruct("Renew", { device: Device });

/**
 * The device renews while another device's push is under way: the server took that push, wrote its
 * rows and hasn't committed. Random workloads leave it out; fixed cases use it. PGlite has one
 * connection, which the renewal would wait for, so there it is a plain `Renew`.
 */
export const RenewDuringPush = Schema.TaggedStruct("RenewDuringPush", { device: Device });

/**
 * The app reconciles the device's keys with the server's: it sends again the renewals the device
 * kept that a restore of the server took back, and while a renewal is due, picks up the newest key
 * and renews it (M5.35).
 */
export const Reconcile = Schema.TaggedStruct("Reconcile", { device: Device });

/**
 * A push the device sent `back` pushes before its last reaches the server again, late, on a
 * connection of its own, as a copy held up on the way would. Its answer goes nowhere.
 */
export const LateDuplicate = Schema.TaggedStruct("LateDuplicate", {
  device: Device,
  back: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
});

/**
 * The student connects the device again with the Notfallkarte or a passkey, as "Neu verbinden"
 * does for a device that refuses the server's chain (M5.36): the device takes the server's chain
 * in place of its own and keeps its outbox, and nothing sealed leaves until a renewal the student
 * reviewed (`Renew`) is installed.
 */
export const Rejoin = Schema.TaggedStruct("Rejoin", { device: Device });

/** The user signs out on the device, which ends its session. Its data and outbox stay. */
export const SignOut = Schema.TaggedStruct("SignOut", { device: Device });

/** The user signs in on the device again, under a new session. */
export const SignIn = Schema.TaggedStruct("SignIn", { device: Device });

/**
 * The device's session ends as its next push reaches the server, as at its expiry: the server
 * closes the connection with 4401 and turns the token away until the user signs in again.
 */
export const EndSession = Schema.TaggedStruct("EndSession", { device: Device });

/**
 * The server's `LISTEN` loses its connection, as when the database restarts. What commits before it
 * listens again a second later pokes nobody, and then every device hears that pokes were missed.
 */
export const LoseListen = Schema.TaggedStruct("LoseListen", {});

const noteSteps = [
  Add,
  Rename,
  Toggle,
  Attach,
  Detach,
  Sign,
  Remove,
  TakeBack,
  LetGo,
  Name,
  Pin,
  Unpin,
  Misplace,
  NewerFormat,
  Lock,
  Unlock,
  Renew,
  Reconcile,
  Rejoin,
] as const;

const readableSteps = [
  Choose,
  Sync,
  CrashDuringSync,
  Crash,
  CrashDuringChoose,
  CrashBeforeQueue,
  WriteAll,
  CrashDuringWriteAll,
  Offline,
  Fault,
  Latency,
  Sever,
  ForgeChoice,
  ForgeUnreadable,
  Offer,
  OfferDuringPulls,
  Dismiss,
  Admit,
  Backup,
  Restore,
  Wait,
  LateDuplicate,
  SignOut,
  SignIn,
  EndSession,
] as const;

/** What happens to the server's database as a whole. */
const serverSteps = [Forget, Collect, Bucket, ServerBackup, ServerRestore, LoseListen] as const;

/** One thing that happens. */
export const Step = Schema.Union([
  ...noteSteps,
  ...readableSteps,
  ...serverSteps,
  RestoreEarlier,
  RenewDuringPush,
]);

export type Step = typeof Step.Type;

export const Workload = Schema.Struct({
  /** Seeds `Random` for everything in the run: ids, client ids, the restore epoch's id. */
  seed: Schema.Int,
  steps: Schema.Array(Step).check(Schema.isMaxLength(60)),
});

export type Workload = typeof Workload.Type;

/** What random workloads draw from: at least 15 steps, so each reaches its faults. */
const Generated = Schema.Struct({
  seed: Schema.Int,
  // `Choose` three times over: it is the one readable command, and most faults act on what
  // commands send.
  steps: Schema.Array(
    Schema.Union([...noteSteps, Choose, Choose, ...readableSteps, ...serverSteps]),
  ).check(Schema.isMinLength(15), Schema.isMaxLength(40)),
});

/**
 * Smaller workloads that may fail the same way: the same length, with padding in place of the
 * steps of each half, then each quarter, down to each single step.
 */
const shrink = (workload: typeof Generated.Type): ReadonlyArray<typeof Generated.Type> => {
  const real = workload.steps.flatMap((step, index) => (isPadding(step) ? [] : [index]));
  const candidates: Array<typeof Generated.Type> = [];

  for (
    let size = Math.ceil(real.length / 2);
    size >= 1;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  ) {
    for (let start = 0; start < real.length; start += size) {
      const padded = new Set(real.slice(start, start + size));

      candidates.push({
        ...workload,
        steps: workload.steps.map((step, index) => (padded.has(index) ? padding : step)),
      });
    }
  }

  return candidates;
};

/**
 * Random workloads. A failure shrinks by padding out steps rather than removing them, so the
 * minimum length holds, and the trace shows only the steps left.
 */
export const arbitrary = Arbitrary.schema(Generated, { shrink });

/** Two notes on both devices of one notebook. */
const shared: ReadonlyArray<Step> = [
  Choose.make({ device: "a", courses: ["course-de"] }),
  Add.make({ device: "a", course: "course-de" }),
  Add.make({ device: "a", course: "course-de" }),
  Sync.make({ device: "a" }),
  Sync.make({ device: "b" }),
];

/** A change of one of the two notes, by a device the round names. */
const Change = Schema.Literals(["Rename", "Sign", "Remove", "Toggle", "Attach", "Detach"]);

const pair = Schema.Literals(["a", "b"]);

const Round = Schema.Struct({
  /** The device that is offline meanwhile, so it runs again what it did. */
  late: pair,
  pick: Schema.Literals([0, 1]),
  theirs: Change,
  first: Change,
  second: Schema.NullOr(Change),
  between: Schema.NullOr(
    Schema.Union([
      Schema.TaggedStruct("CrashDuringSync", { device: pair, statement: Statement(40) }),
      Schema.TaggedStruct("Backup", { device: pair }),
      Schema.TaggedStruct("Restore", { device: pair }),
      Schema.TaggedStruct("Sync", { device: pair }),
    ]),
  ),
  decides: Schema.NullOr(Schema.Literals(["TakeBack", "LetGo"])),
});

const changeBy = (device: typeof pair.Type, pick: number, change: typeof Change.Type): Step =>
  change === "Toggle" ? Toggle.make({ device, pick, done: true }) : { _tag: change, device, pick };

/** Both change one note while `late` is offline, the other's change comes first, and `late` follows. */
const stepsOf = (round: typeof Round.Type): ReadonlyArray<Step> => {
  const { late, pick, decides } = round;
  const other = late === "a" ? "b" : "a";

  return [
    Offline.make({ device: late, offline: true }),
    changeBy(other, pick, round.theirs),
    changeBy(late, pick, round.first),
    ...(round.second === null ? [] : [changeBy(late, pick, round.second)]),
    Sync.make({ device: other }),
    ...(round.between === null ? [] : [round.between]),
    Offline.make({ device: late, offline: false }),
    Sync.make({ device: late }),
    ...(decides === null ? [] : [{ _tag: decides, device: late } as const]),
  ];
};

/** Random rounds of changes to the same two notes, whose conflicts {@link arbitrary} seldom draws. */
export const contested: Arbitrary.Arbitrary<Workload> = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      seed: Schema.Int,
      rounds: Schema.Array(Round).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
    }),
  ),
  ({ seed, rounds }) => ({ seed, steps: [...shared, ...rounds.flatMap(stepsOf)] }),
);

export interface Violation extends Invariants.Violation {
  /**
   * The step after which it showed, counting from 0. `settled` once the world came to rest, and
   * `resumed` once it came to rest again after every device ran one more round.
   */
  readonly step: number | "settled" | "resumed";
}

/** The faults that fire once, and forges, which the result counts. */
export const Counted = Schema.Literals([...oneShots, "forge"]);

export type Counted = typeof Counted.Type;

const isCounted = Schema.is(Counted);

/** Counts of faults armed and fired, all zero. */
export const noFaults = (): Record<Counted, { armed: number; fired: number }> => ({
  dropNextResponse: { armed: 0, fired: 0 },
  duplicateNextPush: { armed: 0, fired: 0 },
  reorderNext: { armed: 0, fired: 0 },
  forge: { armed: 0, fired: 0 },
});

export interface Result {
  /**
   * One line per step with what it did, and one per fault that fired. Every run of the workload
   * behaves the same, so its trace is the same.
   */
  readonly trace: ReadonlyArray<string>;
  readonly violations: ReadonlyArray<Violation>;
  /** How many times a step armed each kind of fault while none was armed, and how often it fired. */
  readonly faults: Readonly<Record<Counted, { readonly armed: number; readonly fired: number }>>;
  /** Every frame either end received, by direction and device, the system identifier replaced. */
  readonly frames: ReadonlyArray<string>;
  /** Every line the server logged and every span it ended, the system identifier replaced. */
  readonly lines: ReadonlyArray<string>;
}

const encodeStep = Schema.encodeEffect(Schema.fromJsonString(Step));

/** How far the clock moves at a time while a step lets the engines work. */
const tick = Duration.millis(50);

/** How long a `Sync` step lets a device work before the next step. */
const syncFor = Duration.seconds(30);

/**
 * How long the world must stay quiet to be at rest: longer than a poke's spread and a write's
 * debounce, so a round a poke or a write asked for has begun.
 */
const calmFor = Duration.seconds(5);

/**
 * How long devices may take to come to rest before they break liveness: the supervisor's longest
 * backoff, 5 minutes, and as long again.
 */
const restLimit = Duration.minutes(10);

/**
 * How many times the devices reconcile their keys before the run's final unlock: one to send again
 * what a restore took back, one to renew a key due after that, one for the rest to pick it up.
 */
const reconcilePasses = 4;

/** How far `Forget` moves the calendar: one day past the command log's period. */
const forgetAfter = Duration.days(Compaction.commandDays + 1);

/** How far `Collect` moves the calendar: one day past a photo's period. */
const collectAfter = Duration.days(Blobs.keptDays + 1);

/** Moves the calendar ahead of the test clock. */
class Calendar extends Context.Service<
  Calendar,
  { readonly skip: (by: Duration.Duration) => Effect.Effect<void> }
>()("@stu/sync/simulation/Simulation/Calendar") {}

/**
 * The test clock, with every timestamp `Calendar.skip` ahead of it while sleeps stay on the test
 * clock. A `TestClock.adjust` by months would wake each repeating timer once per period on the way.
 */
const calendar = Layer.effectContext(
  Effect.gen(function* () {
    const test = yield* TestClock.testClockWith(Effect.succeed);
    let skipped = 0;
    const millis = () => test.currentTimeMillisUnsafe() + skipped;
    const nanos = () => test.currentTimeNanosUnsafe() + BigInt(skipped) * 1_000_000n;

    const clock: TestClock.TestClock = {
      ...test,
      currentTimeMillisUnsafe: millis,
      currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
    };

    const skip = (by: Duration.Duration) =>
      Effect.sync(() => {
        skipped += Duration.toMillis(by);
      });

    return Context.make(Clock.Clock, clock).pipe(Context.add(Calendar, { skip }));
  }),
);

/** A fresh note id: random, as encrypted rows' ids are, so the server can't date them. */
const noteId = Effect.map(World.uuid, (id) => Planner.NoteId.make(`note-${id}`));

/** The photos of a note as the device shows it, in order. */
const photosOf = Effect.fnUntraced(function* (notebook: string, id: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* Effect.orDie(sql<{ readonly data: string }>`
    select data from sync_row_view
    where space = ${notebook} and tbl = ${Planner.Note.name} and id = ${id}
  `);

  return rows.flatMap(({ data }) => Attachments.hashesOf(data));
});

/** The id of the device's `pick`th note in id order, if it has any. */
const picked = (device: World.Device, pick: number) =>
  device.sql(device.notes).pipe(
    Effect.map((ids) => {
      const id = ids[pick % ids.length];

      return id === undefined ? undefined : Planner.NoteId.make(id);
    }),
    Effect.orDie,
  );

/** The school's offer of `course` as an import writes it, in the caller's transaction. */
const offer = (change: { readonly course: string; readonly offered: boolean }) =>
  Effect.flatMap(SyncWriter.Service, (writer) =>
    writer.reconcile(
      World.school,
      Planner.Offer,
      change.offered ? [{ id: change.course, row: { name: change.course } }] : [],
      { covers: (entry) => entry.id === change.course },
    ),
  );

const encodeEnvelope = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(SealedRow.Envelope)),
);

/**
 * The notebook's profile as a build one row format ahead writes it, under the notebook's key epoch.
 * This server refuses a format it doesn't know, so the row goes in as a newer server would store
 * it, with a poke. `None` for a notebook without a key epoch.
 */
const newerProfile = Effect.fnUntraced(function* (account: World.Account) {
  const sql = yield* SqlClient.SqlClient;
  const notebook = World.accounts[account];

  const ct = Uint8Array.from(
    yield* Effect.all(
      Array.from({ length: 64 }, () => Random.nextIntBetween(0, 255)),
      { concurrency: 1 },
    ),
  );

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [space] = yield* sql<{ readonly epoch: number | null }>`
        select key_epoch as epoch from space where id = ${notebook} for no key update
      `;

      if (space === undefined || space.epoch === null) return Option.none<Invariants.Newer>();

      const [bumped] = yield* sql<{ readonly version: number }>`
        update space set version = version + 1 where id = ${notebook}
        returning version::float8 as version
      `;

      if (bumped === undefined)
        return yield* Effect.die(`The locked space ${notebook} disappeared`);

      const envelope = yield* encodeEnvelope(
        SealedRow.Envelope.make({
          format: SealedRow.format + 1,
          suite: CryptoSuite.id,
          keyEpoch: space.epoch,
          author: account,
        }),
      );

      yield* sql`
        insert into sync_row (space_id, tbl, id, version, envelope, ct)
        values (${notebook}, '', ${notebook}, ${bumped.version}, ${envelope}::jsonb, ${ct})
        on conflict (space_id, tbl, id) do update set version = excluded.version, data = null,
          envelope = excluded.envelope, ct = excluded.ct, written_by_client = null,
          written_by_mutation = null
      `;
      yield* Pokes.notify({ spaces: [{ space: notebook, version: bumped.version }], accounts: [] });

      return Option.some({ space: notebook, id: notebook, version: bumped.version });
    }),
  );
});

/** The tables whose rows only devices read. */
const encrypted = Planner.schema.tables.flatMap((table) =>
  table.class === "encrypted" ? [table.name] : [],
);

/**
 * The mutators whose replay may write nothing: a delete once another device deleted the row, a photo
 * the note already has, and a signature once another device signed, which `Unseen.vanished` looks for
 * on a card.
 */
const mayWriteNothing: ReadonlySet<string> = new Set([
  Planner.remove.name,
  Planner.unpin.name,
  Planner.sign.name,
  Planner.attach.name,
]);

/** Where the membership rule reads a notebook's chosen courses. */
const choice = { table: Planner.Choice.name, id: Planner.choiceId, kind: Planner.Course.name };

/** What a step's engine call ended with, in a few words for the trace. */
const describe = <A, E extends { readonly _tag: string }>(
  exit: Exit.Exit<A, E>,
  success: (value: A) => string,
) =>
  Exit.match(exit, {
    onSuccess: success,
    onFailure: (cause) => {
      if (Cause.hasInterruptsOnly(cause)) return "interrupted";
      const error = Cause.findErrorOption(cause);

      return Option.isSome(error) ? `failed ${error.value._tag}` : "died";
    },
  });

const queued = (...mutations: ReadonlyArray<SyncClient.Mutation>) =>
  `queued ${mutations.map((mutation) => `#${mutation.mutationId}`).join(", ")}`;

interface Client {
  readonly id: string;
  readonly settled: number;
}

/** The mutation id a fired forge went out under, which its event names last. */
const forgedId = (event: Faults.Event) => {
  const id = / on mutation (\d+)$/u.exec(event.detail)?.[1];

  return id === undefined
    ? Effect.die(`A forge's event names no mutation id: ${event.detail}`)
    : Effect.succeed(Number(id));
};

export const run = (workload: Workload) =>
  Effect.gen(function* () {
    const world = yield* World.make;

    // The tables are those of the run's schema, which doesn't change during the run. The model's
    // history, which grows with the run, stays out: `Model.refresh` scans each of its rows once.
    const tables = (yield* world.server(Leaks.tables).pipe(Effect.orDie)).filter(
      (table) => !Model.isHistory(table),
    );

    const model = Model.make(world.seals);
    const unseen = Unseen.make();
    const trace: Array<string> = [];
    const violations: Array<Violation> = [];
    const hung: Array<Invariants.Violation> = [];
    /** Calls of several commands that queued only some of them. */
    const partial: Array<Invariants.Violation> = [];

    /** The refusals each device's user dismissed, by client id and mutation id. */
    const dismissed = new Map<World.DeviceId, ReadonlySet<string>>(
      World.deviceIds.map((id) => [id, new Set<string>()]),
    );

    /** Copies of the command log entries `Forget` deleted, which the server applied or refused. */
    const forgotten: Array<Invariants.Forgotten> = [];

    /** The refusals each device filed itself and its user hasn't dismissed, by client id. */
    const filed = new Map<World.DeviceId, ReadonlySet<string>>();
    /** What each device had filed at each of its backups. */
    const filedAtBackup = new Map<World.DeviceId, Array<ReadonlySet<string>>>();
    /** What each device's user had dismissed when its last backup was made. */
    const dismissedAtBackup = new Map<World.DeviceId, Array<ReadonlySet<string>>>();

    // What the run knew of the server when its last backup was made, which a restore brings back.
    let forgottenAtBackup: ReadonlyArray<Invariants.Forgotten> = [];
    let newerAtBackup = new Map<string, Invariants.Newer>();

    /** The command log entries the last restore of the server brought back, `None` before one. */
    let restoredLog = Option.none<ReadonlySet<string>>();

    /** The row versions each device pulled since the last restore of the server. */
    const pulled = new Map<string, Set<string>>();

    /** The first frame since that restore, which only the restored server answered. */
    let pulledFrom = 0;

    /** Each device's base rows at the last check, and the server's rows of its account then. */
    const heldBefore = new Map<
      World.DeviceId,
      { readonly device: ReadonlySet<string>; readonly server: Invariants.Held }
    >();

    /** The devices that may take a new client id because the server was restored under them. */
    const underRestore = new Set<World.DeviceId>();

    /** The `Seal`s with rows the server applied from each device, as the last check read them. */
    const sealedBefore = new Map<World.DeviceId, ReadonlySet<string>>();

    /** The devices whose chain the server had forked at the last check (`World.refusal`). */
    const forkedBefore = new Set<World.DeviceId>();

    /** The devices that waited for the student's review after a rejoin at the last check. */
    const rejoinedBefore = new Set<World.DeviceId>();

    /** Moves the simulated clock once the server answered what it was asked. */
    const advance = (by: Duration.Duration) =>
      Effect.andThen(
        Effect.tap(world.quiet, (answered) =>
          Effect.sync(() => {
            if (!answered) {
              hung.push({
                invariant: "liveness",
                place: "server",
                detail: "the database never answered",
              });
            }
          }),
        ),
        TestClock.adjust(by),
      );

    /**
     * Lets simulated time pass until `done` holds or `limit` passed, and says whether it held. The
     * engines' supervisors, timers and latency all run on this clock.
     */
    const until = Effect.fn("Simulation.until")(function* (
      done: Effect.Effect<boolean>,
      limit: Duration.Duration,
      step: Duration.Duration = tick,
    ) {
      for (let waited = 0; waited < Duration.toMillis(limit); waited += Duration.toMillis(step)) {
        if (yield* done) return true;
        yield* advance(step);
      }

      return yield* done;
    });

    /** The objects of the bucket whose bytes were checked for a marker. */
    const objectsChecked = new Set<string>();

    let markers = 0;
    let framesChecked = 0;
    let linesChecked = 0;
    const deviceLinesChecked = new Map<World.DeviceId, number>();
    const marker = () => Leaks.marker(markers++);

    const faults = noFaults();

    /** The rows a newer build wrote, by space and id, at the version it wrote last. */
    const newer = new Map<string, Invariants.Newer>();

    /** Each device's client id and the last mutation id it settled, as the last check read them. */
    const clients = new Map<World.DeviceId, Client>();

    /** Every client id each device had when a check read it. */
    const clientIds = new Map<World.DeviceId, Set<string>>();

    const noteClient = (on: World.DeviceId, client: Client) => {
      clientIds.set(on, new Set([...(clientIds.get(on) ?? []), client.id]));
      clients.set(on, client);
    };

    /**
     * The newest mutation id the server held under a client id when a device was restored into it
     * with fewer settled. The restored device may make other commands under the ids up to it.
     */
    const restoredBehind = new Map<string, number>();

    const clientOf = (on: World.Device) =>
      on
        .sql(
          Effect.map(Outbox.meta, (meta): Client => ({
            id: meta.clientId,
            settled: meta.settledMutationId,
          })),
        )
        .pipe(Effect.orDie);

    /** The mutation ids each device's fired forges went out under, since its client id changed. */
    const forgedIds = new Map<World.DeviceId, ReadonlyArray<number>>();

    /** The ids whose sealed bytes each device's rejoins dropped, since its client id changed. */
    const resealedIds = new Map<World.DeviceId, ReadonlyArray<number>>();

    /**
     * Whether the device may have sent two different commands under one id of `client` that it
     * hasn't settled, which makes the server refuse the id: its own after one the server took
     * before a restore, its own and a forge's in either order, or its own sealed again after a
     * rejoin dropped the bytes the server took.
     */
    const renumberCalledFor = (on: World.DeviceId, client: Client) =>
      underRestore.has(on) ||
      (restoredBehind.get(client.id) ?? 0) > client.settled ||
      [...(forgedIds.get(on) ?? []), ...(resealedIds.get(on) ?? [])].some(
        (id) => id > client.settled,
      );

    /** Arms a fault on `on` and counts it, unless one of its kind was armed already. */
    const arm = Effect.fn("Simulation.arm")(function* (
      on: World.Device,
      kind: Counted,
      arming: Effect.Effect<void>,
    ) {
      const before = yield* SubscriptionRef.get(on.faults.settings);
      const armed = kind === "forge" ? Option.isSome(before.forge) : before[kind];

      yield* arming;

      if (armed) return "armed already";
      faults[kind].armed += 1;

      return "armed";
    });

    /** Traces the connections that closed and the faults that fired since the last call. */
    const traceEvents = Effect.gen(function* () {
      for (const close of yield* world.closed) trace.push(`  closed ${close}`);

      for (const event of yield* world.sessions.events) trace.push(`  ${event}`);

      for (const each of world.devices.values()) {
        for (const event of yield* each.fired) {
          if (!isCounted(event.fault)) continue;
          faults[event.fault].fired += 1;
          trace.push(`  ${each.id} fired ${event.fault}: ${event.detail}`);

          if (event.fault === "forge") {
            forgedIds.set(each.id, [...(forgedIds.get(each.id) ?? []), yield* forgedId(event)]);
          }
        }
      }
    });

    const device = (id: World.DeviceId) => {
      const found = world.devices.get(id);

      return found === undefined ? Effect.die(`No device ${id}`) : Effect.succeed(found);
    };

    /** Whether the device holds the account's newest root key. */
    const holdsNewest = (on: World.Device) => on.holds(world.holding(on.account).keys);

    /** Why the device's pin stands outside its account's chain, if it does (`World.refusal`). */
    const refusalOf = (on: World.Device) =>
      Effect.map(on.pin, (pin) => world.refusal(on.account, pin));

    /**
     * Whether the device keeps a renewal the server would take back now, as its table holds it, so
     * a re-send that never went out can't pass for a justified refusal.
     */
    const unsent = Effect.fn("Simulation.unsent")(function* (on: World.Device) {
      const newest = world.holding(on.account).keys.generation;
      const [oldest] = yield* on.sql(Invariants.keptRenewals(newest));

      return oldest !== undefined && (yield* world.wouldTake(on.account, oldest));
    });

    /**
     * Why the device may refuse the server's keys: the chain forked under the record it pins, or
     * lacks it while the device keeps nothing the server would take back.
     */
    const refusedFor = Effect.fn("Simulation.refusedFor")(function* (on: World.Device) {
      const refusal = yield* refusalOf(on);

      if (!Option.contains(refusal, "behind")) return refusal;

      return (yield* unsent(on)) ? Option.none<"fork" | "behind">() : refusal;
    });

    /**
     * Renews the account's root key on `on`, which must hold the newest one, as a removal after a
     * fresh sign-in does, or for a due renewal when `automatic`. One the student reviewed names its
     * record first, which lifts the hold of a device that rejoined the server's chain. The device
     * keeps what the server answered, to send again after a restore.
     */
    const renewOn = Effect.fn("Simulation.renewOn")(function* (
      on: World.Device,
      automatic: boolean,
    ) {
      if (!(yield* holdsNewest(on))) return "without the newest key, no renewal";
      const next = yield* world.successor(on.account);
      const generation = next.keys.generation;

      const made = yield* on.engine(
        Effect.flatMap(SyncClient.Service, (sync) => sync.renewal(next.keys, next.record)),
      );

      if (Exit.isFailure(made)) return describe(made, () => "");
      const renewal = made.value;

      if (Option.isNone(renewal)) return "keys missing, no renewal";

      if (!automatic) {
        const named = yield* on.engine(
          Effect.flatMap(SyncClient.Service, (sync) => sync.reviewed(next.record)),
        );

        if (Exit.isFailure(named)) return describe(named, () => "");
      }

      const answer = yield* world.renew(on.account, next, renewal.value, automatic);

      if (answer === "stale") return "stale, no renewal";

      if (answer === "not-fresh") return "no fresh sign-in after a restore, no renewal";

      const kept = yield* on.engine(
        Effect.flatMap(SyncClient.Service, (sync) =>
          sync
            .opened(renewal.value.boxes, next.keys, next.record)
            .pipe(
              Effect.andThen(sync.unlock(next.keys, world.holding(on.account).chain)),
              Effect.andThen(sync.keep([answer])),
            ),
        ),
      );

      return describe(kept, () => `renewed to generation ${generation}`);
    });

    /**
     * What the app does when it reconciles the device's keys: sends again the renewals it kept past
     * the server's newest, and while a renewal is due, picks up the newest key and renews it.
     */
    const reconcile = Effect.fn("Simulation.reconcile")(function* (on: World.Device) {
      if ((yield* SubscriptionRef.get(on.faults.settings)).offline) return "offline";

      if (Option.isNone(yield* world.sessions.current(on.id))) return "signed out";
      const done: Array<string> = [];
      const newest = world.holding(on.account).keys.generation;

      const kept = yield* on.engine(
        Effect.flatMap(SyncClient.Service, (sync) => sync.toResend(newest)),
      );

      if (Exit.isFailure(kept)) return describe(kept, () => "");

      if (kept.value.length > 0) {
        const answers = yield* world.resend(on.account, kept.value);
        done.push(`sent ${kept.value.length} renewals again: ${answers.join(", ")}`);
      }

      if (world.due(on.account) && !(yield* holdsNewest(on))) {
        done.push(describe(yield* on.unlock, () => "unlocked"));
      }

      // A device that rejoined the server's chain renews only through the student's review: an
      // automatic renewal would seal to every way in the server lists.
      if (world.due(on.account) && (yield* on.rejoined)) {
        done.push("waits for the review, no renewal");
      } else if (world.due(on.account)) {
        // After a restore, the app asks "Kurz bestätigen" and shows the ways in first; the student
        // confirms, and the renewal goes with a fresh sign-in.
        const automatic = yield* renewOn(on, true);
        const confirmed = automatic.startsWith("no fresh sign-in");

        done.push(confirmed ? `${automatic}, confirmed: ${yield* renewOn(on, false)}` : automatic);
      }

      return done.length === 0 ? "nothing to do" : done.join(", ");
    });

    /** The keys of the commands each device's `confirmed` handles counted as applied. */
    const confirmed = new Map<World.DeviceId, Array<string>>();

    /** When each device's handle counted each key as applied, by `"<device> <key>"`. */
    const confirmedAt = new Map<string, number>();

    /**
     * The confirmed keys each device no longer held when its database came back from a backup. A
     * restore of the server may lose them, since nothing holds them to send again (ADR 0021).
     */
    const letGo = new Map<World.DeviceId, Set<string>>();

    /** The confirmed keys `dropLost` stopped expecting, which a later restore may hold again. */
    const aside = new Map<World.DeviceId, Set<string>>();

    /** How many commands each device made under each key, which the server may apply once each. */
    const made = new Map<World.DeviceId, Map<string, number>>(
      World.deviceIds.map((id) => [id, new Map<string, number>()]),
    );

    const noted = new Set<string>();

    /** `Invariants.emptySeal` of each command a device made that may go out without rows. */
    const emptySeals = new Map<World.DeviceId, Set<string>>(
      World.deviceIds.map((id) => [id, new Set<string>()]),
    );

    /** Lets the server apply one more command under `key` from `on`. */
    const allowOnce = (on: World.DeviceId, key: string) => {
      const counts = made.get(on) ?? new Map<string, number>();
      counts.set(key, (counts.get(key) ?? 0) + 1);
      made.set(on, counts);
    };

    /** Counts the command `on` queued under `mutationId`, which it holds waiting or settled. */
    const noteMade = Effect.fnUntraced(function* (on: World.Device, mutationId: number) {
      const command = yield* on.sql(Invariants.madeCommand(mutationId)).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.die(`${on.id} holds no command #${mutationId}`),
            onSome: Effect.succeed,
          }),
        ),
      );

      const key = yield* Invariants.commandKey(command);
      const once = `${on.id} ${mutationId} ${key}`;

      // A write that finished before its crash counts once, from the step and from the crash.
      if (!noted.has(once)) {
        noted.add(once);
        allowOnce(on.id, key);
      }

      if (mayWriteNothing.has(command.name)) {
        emptySeals.get(on.id)?.add(Invariants.emptySeal(command.at));
      }

      return { command, key };
    });

    /** Keeps the key of a command `on` queued once its handle counts it as applied. */
    const follow = Effect.fnUntraced(function* (
      on: World.Device,
      { mutationId, confirmed: handle }: SyncClient.Mutation,
    ) {
      const { key } = yield* noteMade(on, mutationId);

      yield* Effect.forkScoped(
        Effect.andThen(handle, () =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            confirmed.set(on.id, [...(confirmed.get(on.id) ?? []), key]);
            confirmedAt.set(`${on.id} ${key}`, now);
          }),
        ).pipe(Effect.ignore),
      );
    });

    /** Runs a command on `on`, and follows it. */
    const mutate = Effect.fnUntraced(function* <E extends { readonly _tag: string }>(
      on: World.Device,
      run: (sync: SyncClient.Interface) => Effect.Effect<SyncClient.Mutation, E>,
    ) {
      const exit = yield* on.engine(Effect.flatMap(SyncClient.Service, run));

      if (Exit.isSuccess(exit)) yield* follow(on, exit.value);

      return describe(exit, queued);
    });

    /**
     * Runs a change on `on` whose form has gone, and follows it. Unless a crash cut the call short,
     * a refusal stands filed at `entry` afterwards, and nothing does after a change that worked.
     */
    const change = Effect.fnUntraced(function* <
      Args,
      E extends { readonly _tag: string },
      Writes extends ReadonlyArray<Definition.Any>,
    >(
      on: World.Device,
      mutator: Definition.Mutator<string, Args, E, Writes>,
      args: Args,
      entry: string,
    ) {
      const exit = yield* on.engine(
        Effect.flatMap(SyncClient.Service, (sync) =>
          sync.mutateOrFile(mutator, args, { open: () => false, entry }),
        ),
      );

      if (Exit.isFailure(exit)) return describe(exit, () => "");
      const { clientId } = SyncClient.filed(mutator, entry);
      const others = [...(filed.get(on.id) ?? [])].filter((each) => each !== clientId);
      filed.set(on.id, new Set(Option.isNone(exit.value) ? [...others, clientId] : others));

      if (Option.isNone(exit.value)) return `filed ${clientId}`;
      yield* follow(on, exit.value.value);

      return queued(exit.value.value);
    });

    /** The values the device keeps for its student. */
    const cards = (on: World.Device) => on.sql(SyncClient.replaced.run()).pipe(Effect.orDie);

    /** The note as `on` shows it, and as the server last sent it. */
    const noteOn = (on: World.Device, id: string) =>
      on.sql(Invariants.shownAndPulled(on.notebook, Planner.Note.name, id));

    /** `change` of note `id` that may take a text or signature away. */
    const changeNote = Effect.fnUntraced(function* (
      on: World.Device,
      id: string,
      act: { readonly on: Unseen.Field | "all"; readonly signs?: string },
      run: Effect.Effect<string, never, Scope.Scope>,
    ) {
      const before = yield* noteOn(on, id);
      const done = yield* run;

      if (done.startsWith("queued")) {
        const after = yield* noteOn(on, id);
        unseen.acted(on.id, { note: id, ...act }, before.shown, after);
      }

      return done;
    });

    const lastMutationId = (on: World.Device) =>
      on.sql(Effect.map(Outbox.meta, (meta) => meta.lastMutationId)).pipe(Effect.orDie);

    /** The commands of a `WriteAll`. */
    const several = Effect.fnUntraced(function* (
      on: World.Device,
      { courses, notes }: Pick<typeof WriteAll.Type, "courses" | "notes">,
    ) {
      const notebook = on.notebook;
      const [course] = courses;
      const ids = yield* Effect.replicateEffect(noteId, notes);

      return [
        SyncClient.call(Planner.choose, { notebook, school: World.school, courses }),
        ...ids.map((id) => SyncClient.call(Planner.add, { notebook, id, course, title: marker() })),
        SyncClient.call(Planner.pin, { notebook, course, label: marker() }),
      ];
    });

    /** Runs the calls in one `mutateAll` on `on`, and follows each command. */
    const mutateAll = Effect.fnUntraced(function* (
      on: World.Device,
      calls: Effect.Success<ReturnType<typeof several>>,
    ) {
      const before = yield* lastMutationId(on);

      const exit = yield* on.engine(
        Effect.flatMap(SyncClient.Service, (sync) => sync.mutateAll(calls)),
      );

      if (Exit.isSuccess(exit)) {
        for (const mutation of exit.value) yield* follow(on, mutation);
      }

      const made = (yield* lastMutationId(on)) - before;

      if (made !== 0 && made !== calls.length) {
        partial.push({
          invariant: "all-or-none",
          place: `device ${on.id}`,
          detail: `a call of ${calls.length} commands queued ${made}`,
        });
      }

      return describe(exit, (mutations) => queued(...mutations));
    });

    /**
     * Forgets the confirmations of `on` that a restore lost as ADR 0021 accepts: of the device's,
     * those neither the server's log nor the device holds; of the server's, those the device let go
     * or confirmed over 7 days before. Its history isn't asked, so a history the engine lost shows.
     */
    const dropLost = Effect.fnUntraced(function* (on: World.Device, restored: "device" | "server") {
      const mine = clientIds.get(on.id) ?? new Set<string>();

      const logged = yield* Effect.forEach(
        [...forgotten, ...(yield* world.server(Invariants.entries))].filter(
          (entry) => mine.has(entry.client_id) && entry.reason === null,
        ),
        Invariants.entryKey,
        { concurrency: 1 },
      );

      const waiting = yield* Effect.forEach(
        yield* on.sql(Outbox.pending).pipe(Effect.orDie),
        Invariants.commandKey,
        { concurrency: 1 },
      );

      const kept = new Set([...logged, ...waiting]);
      const gone = letGo.get(on.id) ?? new Set<string>();
      const dropped = aside.get(on.id) ?? new Set<string>();
      letGo.set(on.id, gone);
      aside.set(on.id, dropped);

      const keep = (keys: ReadonlyArray<string>, expected: (key: string) => boolean) => {
        confirmed.set(on.id, keys.filter(expected));

        for (const key of keys) if (!expected(key)) dropped.add(key);
      };

      if (restored === "device") {
        const holds = new Set([...waiting, ...(yield* on.sql(Invariants.settledKeys))]);
        const back = [...dropped].filter((key) => holds.has(key));

        for (const key of back) dropped.delete(key);

        for (const key of gone) if (holds.has(key)) gone.delete(key);
        const keys = [...(confirmed.get(on.id) ?? []), ...back];

        for (const key of keys) if (!holds.has(key)) gone.add(key);
        keep(keys, (key) => kept.has(key) || holds.has(key));

        return;
      }

      const now = yield* Clock.currentTimeMillis;

      const recent = (key: string) =>
        now - (confirmedAt.get(`${on.id} ${key}`) ?? now) <= Outbox.keepSettledFor;

      keep(confirmed.get(on.id) ?? [], (key) => kept.has(key) || (!gone.has(key) && recent(key)));
    });

    /** The commands `on` shows as refused, under any of its client ids. */
    const refusedBy = (on: World.Device) =>
      Effect.map(on.sql(SyncClient.refusals.run()).pipe(Effect.orDie), (refused) =>
        refused.map((each) => ({
          ...each,
          mode: Planner.schema.byName.mutators.Mutate.has(each.name)
            ? ("Mutate" as const)
            : ("Seal" as const),
        })),
      );

    const choose = (on: World.Device, courses: ReadonlyArray<string>) =>
      mutate(on, (sync) =>
        sync.mutate(Planner.choose, { notebook: on.notebook, school: World.school, courses }),
      );

    /**
     * Whether `idle` holds and still holds after `calmFor`, with nothing run on the server
     * meanwhile. A device waiting out a poke's spread looks idle, so the round the poke asked for
     * shows only as server work. The clock first moves one tick, so a poke on its way lands and its
     * wait starts before the jump.
     */
    const stillIdle = Effect.fn("Simulation.stillIdle")(function* (idle: Effect.Effect<boolean>) {
      if (!(yield* idle)) return false;
      const ran = world.serverLines().length;
      yield* advance(tick);
      yield* advance(calmFor);

      return (yield* idle) && world.serverLines().length === ran;
    });

    /** Lets `on` work until it is idle and stays so, for at most `limit`. */
    const syncing = (on: World.Device, limit: Duration.Duration = syncFor) =>
      Effect.map(until(stillIdle(on.idle), limit), (idle) => (idle ? "idle" : "busy"));

    /** Runs `write` on `on` and crashes it before the statement `at` names. */
    const crashWhileWriting = Effect.fnUntraced(function* (
      on: World.Device,
      write: Effect.Effect<string, never, Scope.Scope>,
      at: number | RegExp,
      named: string,
    ) {
      const before = yield* lastMutationId(on);
      const stopped = yield* on.stopBefore(at);
      const work = yield* Effect.forkChild(write);

      yield* Effect.raceFirst(Deferred.await(stopped), Fiber.await(work));
      const reached = yield* Deferred.poll(stopped);
      yield* on.crash;
      const outcome = yield* Fiber.join(work);
      const after = yield* lastMutationId(on);

      // A write that committed past a named statement without meeting it means its SQL changed.
      if (after > before && Option.isNone(reached) && at instanceof RegExp) {
        return yield* Effect.die(`The write committed without a statement matching ${at}`);
      }

      if (after > before) {
        for (let id = before + 1; id <= after; id++) yield* noteMade(on, id);

        return `committed #${after}, then crashed`;
      }

      return Option.isSome(reached)
        ? `crashed before ${named} of the write, which queued nothing`
        : `${outcome}, then crashed`;
    });

    const backUp = Effect.andThen(
      world.backupServer,
      Effect.sync(() => {
        forgottenAtBackup = [...forgotten];
        newerAtBackup = new Map(newer);
      }),
    );

    const bucketDown = (down: boolean) =>
      Effect.map(world.server(MemoryBucket.Service), (bucket) => void (bucket.down = down));

    const apply = Effect.fnUntraced(function* (step: Step) {
      switch (step._tag) {
        case "Add":
        case "Rename":
        case "Toggle":
        case "Sign":
        case "Remove": {
          const on = yield* device(step.device);
          const notebook = on.notebook;

          if (step._tag === "Add") {
            const id = yield* noteId;

            return yield* change(
              on,
              Planner.add,
              { notebook, id, course: step.course, title: marker() },
              id,
            );
          }

          const id = yield* picked(on, step.pick);

          if (id === undefined) return "no note";

          switch (step._tag) {
            case "Rename":
              return yield* changeNote(
                on,
                id,
                { on: "title" },
                change(on, Planner.rename, { notebook, id, title: marker() }, id),
              );
            case "Toggle":
              return yield* change(
                on,
                Planner.toggle,
                { notebook, id, done: step.done ? marker() : null },
                id,
              );
            case "Sign": {
              const signed = marker();

              return yield* changeNote(
                on,
                id,
                { on: "signed", signs: signed },
                change(on, Planner.sign, { notebook, id, signed }, id),
              );
            }

            case "Remove":
              return yield* changeNote(
                on,
                id,
                { on: "all" },
                change(on, Planner.remove, { notebook, id }, id),
              );
          }
        }

        case "TakeBack": {
          const on = yield* device(step.device);
          const [oldest] = yield* cards(on);

          if (oldest === undefined) return "nothing to take back";
          const field = oldest.part[0] === "signed" ? "signed" : "title";

          const done = yield* changeNote(
            on,
            oldest.id,
            { on: oldest.part.length === 0 ? "all" : field },
            Effect.gen(function* () {
              const exit = yield* on.engine(
                Effect.flatMap(SyncClient.Service, (sync) => sync.restore(oldest)),
              );

              if (Exit.isFailure(exit) || Option.isNone(exit.value)) {
                return describe(exit, () => "gone already");
              }

              yield* follow(on, exit.value.value);

              return queued(exit.value.value);
            }),
          );

          if (done.startsWith("queued")) unseen.takenBack(on.id, oldest);

          return done;
        }

        case "LetGo": {
          const on = yield* device(step.device);
          const [oldest] = yield* cards(on);

          if (oldest === undefined) return "nothing to let go";

          const exit = yield* on.engine(
            Effect.flatMap(SyncClient.Service, (sync) => sync.forget(oldest)),
          );

          if (Exit.isSuccess(exit)) unseen.decided(on.id, [oldest]);

          return describe(exit, () => `let go ${oldest.id}`);
        }

        case "Attach":
        case "Detach": {
          const on = yield* device(step.device);
          const notebook = on.notebook;
          const id = yield* picked(on, step.pick);

          if (id === undefined) return "no note";

          if (step._tag === "Attach") {
            const { sealed, ref } = yield* world.photograph(marker());

            return yield* changeNote(
              on,
              id,
              { on: Unseen.photo(ref.blob) },
              mutate(on, (sync) =>
                sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
              ),
            );
          }

          const [blob] = yield* on.sql(photosOf(notebook, id));

          return blob === undefined
            ? "no photo"
            : yield* changeNote(
                on,
                id,
                { on: Unseen.photo(blob) },
                mutate(on, (sync) => sync.mutate(Planner.detach, { notebook, id, blob })),
              );
        }

        case "Name": {
          const on = yield* device(step.device);

          return yield* change(
            on,
            Planner.name,
            { notebook: on.notebook, name: marker() },
            on.notebook,
          );
        }

        case "Pin":
        case "Unpin": {
          const on = yield* device(step.device);
          const notebook = on.notebook;

          return yield* step._tag === "Pin"
            ? change(
                on,
                Planner.pin,
                { notebook, course: step.course, label: marker() },
                step.course,
              )
            : change(on, Planner.unpin, { notebook, course: step.course }, step.course);
        }

        case "Misplace": {
          const on = yield* device(step.device);
          const course = World.offered[0];

          return yield* change(
            on,
            Planner.misplace,
            { notebook: on.notebook, course, label: marker() },
            course,
          );
        }

        case "NewerFormat": {
          const written = yield* world.server(newerProfile(step.account)).pipe(Effect.orDie);

          if (Option.isNone(written)) return "no key epoch yet";
          newer.set(`${written.value.space} ${written.value.id}`, written.value);

          return `wrote v${written.value.version}`;
        }

        case "Lock": {
          const on = yield* device(step.device);
          yield* on.lock;
          const waiting = yield* on.sql(Outbox.pending).pipe(Effect.orDie);
          const kept = waiting.filter((command) => command.sealed !== null).length;

          return `locked, ${kept} sealed ${kept === 1 ? "command" : "commands"} kept`;
        }

        case "Unlock": {
          const on = yield* device(step.device);

          if (yield* holdsNewest(on)) return "unlocked already";

          return describe(yield* on.unlock, () => "unlocked");
        }

        case "Renew": {
          const on = yield* device(step.device);

          if ((yield* SubscriptionRef.get(on.faults.settings)).offline)
            return "offline, no renewal";

          if (Option.isNone(yield* world.sessions.current(on.id))) {
            return "signed out, no renewal";
          }

          return yield* renewOn(on, false);
        }

        case "RenewDuringPush": {
          const on = yield* device(step.device);

          if (!world.concurrent) {
            return `${yield* renewOn(on, false)} with no push alongside, on one connection`;
          }

          const holding = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          // A command goes into the log last, so a push that waits for it has written its rows.
          const blocking = yield* Effect.forkChild(
            world
              .server(
                Effect.flatMap(SqlClient.SqlClient, (sql) =>
                  sql.withTransaction(
                    Effect.gen(function* () {
                      yield* sql`lock table command_log in share mode`;
                      yield* Deferred.succeed(holding, undefined);
                      yield* Deferred.await(release);
                    }),
                  ),
                ),
              )
              .pipe(Effect.orDie),
          );

          yield* Deferred.await(holding);

          for (const each of devices) yield* each.resume;

          let pushing = false;

          for (let ticks = 0; ticks < 600 && !pushing; ticks++) {
            yield* TestClock.adjust(tick);
            pushing = yield* world.server(Invariants.waitingFor("command_log"));
          }

          // A case that raced nothing would pass without having tested anything.
          if (!pushing) return yield* Effect.die("No push was under way to renew during");

          const renewing = yield* Effect.forkChild(renewOn(on, false));

          // The renewal ends, or waits for a lock the push holds.
          const waits = Effect.repeat(world.server(Invariants.waitingForTransaction), {
            until: (waiting) => waiting,
          });

          const order = yield* Effect.raceFirst(
            Effect.as(waits, "after"),
            Effect.as(Fiber.await(renewing), "before"),
          );

          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(blocking);
          const renewed = yield* Fiber.join(renewing);
          yield* world.quiet;

          return `${renewed}, ${order} the push`;
        }

        case "Reconcile":
          return yield* reconcile(yield* device(step.device));

        case "Rejoin": {
          const on = yield* device(step.device);

          if ((yield* SubscriptionRef.get(on.faults.settings)).offline) return "offline, no rejoin";

          if (Option.isNone(yield* world.sessions.current(on.id))) return "signed out, no rejoin";

          const client = yield* clientOf(on);

          const sealed = (yield* on.sql(Outbox.pending).pipe(Effect.orDie)).filter(
            (command) => command.mode === "Seal" && command.sealed !== null,
          );

          const rejoined = yield* on.rejoin;
          // What the stopped engine had sent lands before the next check counts what it sealed.
          yield* world.quiet;

          // The swap drops what the push sealed. Bytes the server took and never answered seal
          // again, so that command may run once more, under a new client id.
          const held = yield* world.server(Invariants.lastMutationId(client.id));
          const taken = sealed.filter((command) => command.mutationId <= held);

          for (const command of taken) allowOnce(on.id, yield* Invariants.commandKey(command));

          resealedIds.set(on.id, [
            ...(resealedIds.get(on.id) ?? []),
            ...taken.map((command) => command.mutationId),
          ]);

          return describe(rejoined, () => "rejoined the server's chain");
        }

        case "LateDuplicate": {
          const pushes = world
            .frames()
            .flatMap((frame) =>
              frame.device === step.device && frame.direction === "up"
                ? Network.pushRequests(frame.data)
                : [],
            );

          const request = pushes[pushes.length - 1 - step.back];

          if (request === undefined) return "no push to copy";

          return (yield* world.replay(step.device, request))
            ? `sent push request ${request.id} again`
            : "signed out, nothing sent";
        }

        case "SignOut":
          return (yield* world.sessions.signOut(step.device)) ? "signed out" : "signed out already";

        case "SignIn":
          return (yield* world.sessions.signIn(step.device)) ? "signed in" : "signed in already";

        case "EndSession": {
          yield* world.sessions.endOnPush(step.device);

          return "armed";
        }

        case "Bucket": {
          yield* bucketDown(step.down);

          return step.down ? "stopped answering" : "answers";
        }

        case "LoseListen": {
          yield* world.loseListen;

          return "lost LISTEN";
        }

        case "Choose":
          return yield* choose(yield* device(step.device), step.courses);

        case "Sync":
          return yield* syncing(yield* device(step.device));

        case "CrashDuringSync": {
          const on = yield* device(step.device);
          const stopped = yield* on.stopBefore(step.statement);
          yield* on.resume;
          const reached = yield* until(Deferred.isDone(stopped), syncFor);
          const inRound = yield* on.syncing;
          const ran = yield* on.statements;
          yield* on.crash;

          if (!reached) return `crashed after ${ran} statements, none of them the stop`;
          const at = yield* Deferred.await(stopped);

          return `crashed before statement ${at.statement}${at.inTransaction ? " in a transaction" : ""}${inRound ? " of a round" : ", between rounds"}`;
        }

        case "CrashDuringChoose": {
          const on = yield* device(step.device);

          return yield* crashWhileWriting(
            on,
            choose(on, step.courses),
            step.statement,
            `statement ${step.statement}`,
          );
        }

        case "CrashBeforeQueue": {
          const on = yield* device(step.device);

          return yield* crashWhileWriting(
            on,
            choose(on, step.courses),
            /^\s*insert into sync_outbox/iu,
            "the outbox insert",
          );
        }

        case "WriteAll": {
          const on = yield* device(step.device);

          return yield* mutateAll(on, yield* several(on, step));
        }

        case "CrashDuringWriteAll": {
          const on = yield* device(step.device);

          return yield* crashWhileWriting(
            on,
            mutateAll(on, yield* several(on, step)),
            step.statement,
            `statement ${step.statement}`,
          );
        }

        case "Crash": {
          yield* (yield* device(step.device)).crash;

          return "restarted";
        }

        case "Offline": {
          const on = yield* device(step.device);
          yield* on.faults.setOffline(step.offline);

          if (!step.offline) return "online";
          const waiting = yield* on.sql(Invariants.deviceHeld(encrypted));

          // A device cut off in the middle of a snapshot, as after a restore of the server.
          return waiting.waiting.size === 0
            ? "offline"
            : `offline, waiting for the snapshot of ${[...waiting.waiting].sort().join(", ")}`;
        }

        case "Fault": {
          const on = yield* device(step.device);

          return yield* arm(on, step.fault, on.faults.arm(step.fault));
        }

        case "Latency": {
          yield* (yield* device(step.device)).faults.setLatency(Duration.millis(step.millis));

          return "set";
        }

        case "Sever": {
          yield* world.network.sever(step.device);

          return "severed";
        }

        case "ForgeChoice": {
          const on = yield* device(step.device);

          // Arguments the server must refuse: a course the school never offers.
          const forge = Faults.Forge.RewriteArgs({
            mutator: Planner.choose.name,
            args: { notebook: on.notebook, school: World.school, courses: [World.unknownCourse] },
          });

          return yield* arm(on, "forge", on.faults.forge(forge));
        }

        case "ForgeUnreadable": {
          const on = yield* device(step.device);
          const leaked = Leaks.forgedMarker(markers++);

          const forge = step.unknownMutator
            ? Faults.Forge.RewriteArgs({
                mutator: Planner.choose.name,
                name: "note.leak",
                args: { title: leaked },
              })
            : Faults.Forge.RewriteArgs({
                mutator: Planner.choose.name,
                args: { notebook: on.notebook, school: World.school, courses: leaked },
              });

          return yield* arm(on, "forge", on.faults.forge(forge));
        }

        case "Offer": {
          yield* world.server(offer(step)).pipe(Effect.orDie);

          return step.offered ? "offered" : "withdrawn";
        }

        case "OfferDuringPulls": {
          const done = step.offered ? "offered" : "withdrawn";

          if (!world.concurrent) {
            yield* world.server(offer(step)).pipe(Effect.orDie);

            return `${done} with no pull alongside, on one connection`;
          }

          const holding = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          const importing = yield* Effect.forkChild(
            world
              .server(
                Effect.flatMap(SqlClient.SqlClient, (sql) =>
                  sql.withTransaction(
                    Effect.gen(function* () {
                      yield* sql`lock table sync_row in access exclusive mode`;
                      yield* offer(step);
                      yield* Deferred.succeed(holding, undefined);
                      yield* Deferred.await(release);
                    }),
                  ),
                ),
              )
              .pipe(Effect.orDie),
          );

          yield* Deferred.await(holding);

          for (const each of devices) yield* each.resume;

          // The database can't answer the pull until the import commits, so the clock moves
          // without waiting for it here.
          let waited = false;

          for (let ticks = 0; ticks < 600 && !waited; ticks++) {
            yield* TestClock.adjust(tick);
            waited = yield* world.server(Invariants.waitingFor("sync_row"));
          }

          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(importing);
          yield* world.quiet;

          return waited ? `${done} while a device waited for it` : `${done}, nothing waited`;
        }

        case "Dismiss": {
          const on = yield* device(step.device);

          const exit = yield* on.engine(
            Effect.gen(function* () {
              const sync = yield* SyncClient.Service;
              const [oldest] = yield* on.sql(SyncClient.refusals.run());

              if (oldest === undefined) return "nothing to dismiss";
              yield* sync.dismiss(oldest);
              const earlier = dismissed.get(on.id) ?? [];
              dismissed.set(
                on.id,
                new Set([...earlier, `${oldest.clientId} ${oldest.mutationId}`]),
              );
              const kept = [...(filed.get(on.id) ?? [])].filter((id) => id !== oldest.clientId);
              filed.set(on.id, new Set(kept));

              return `dismissed #${oldest.mutationId}`;
            }),
          );

          return describe(exit, (done) => done);
        }

        case "Backup": {
          const on = yield* device(step.device);

          yield* on.backup;
          dismissedAtBackup.set(on.id, [
            ...(dismissedAtBackup.get(on.id) ?? []),
            dismissed.get(on.id) ?? new Set(),
          ]);
          filedAtBackup.set(on.id, [
            ...(filedAtBackup.get(on.id) ?? []),
            filed.get(on.id) ?? new Set(),
          ]);
          unseen.backup(on.id);

          return "backed up";
        }

        case "Restore":
        case "RestoreEarlier": {
          const on = yield* device(step.device);
          const earlier = step._tag === "Restore" ? 0 : 1;

          if (!(yield* on.restore(earlier))) return "no backup";
          dismissed.set(on.id, dismissedAtBackup.get(on.id)?.at(-1 - earlier) ?? new Set());
          filed.set(on.id, filedAtBackup.get(on.id)?.at(-1 - earlier) ?? new Set());
          yield* world.quiet;
          yield* world.server(model.refresh(forgotten));
          unseen.restored(on.id, earlier, model);
          const restored = yield* clientOf(on);
          const held = yield* world.server(Invariants.lastMutationId(restored.id));

          if (held > restored.settled) restoredBehind.set(restored.id, held);
          noteClient(on.id, restored);
          forgedIds.delete(on.id);
          resealedIds.delete(on.id);
          yield* dropLost(on, "device");

          // A Seal the backup holds unsealed may be what the old copy sealed and sent, under an id
          // the server used or one the device goes back to after a restore. Sealed again it has
          // other bytes, so it may run once more (ADR 0042).
          const mine = clientIds.get(on.id) ?? new Set<string>();

          const applied = new Set(
            yield* Effect.forEach(
              (yield* world.server(Invariants.entries)).filter(
                (entry) => mine.has(entry.client_id) && entry.reason === null,
              ),
              Invariants.entryKey,
              { concurrency: 1 },
            ),
          );

          for (const command of yield* on.sql(Outbox.pending).pipe(Effect.orDie)) {
            if (command.mode !== "Seal" || command.sealed !== null) continue;
            const key = yield* Invariants.commandKey(command);

            if (command.mutationId <= held || applied.has(key)) allowOnce(on.id, key);
          }

          return "restored the backup";
        }

        case "Admit": {
          yield* world
            .server(
              Effect.flatMap(Spaces.Service, (spaces) =>
                step.admitted
                  ? spaces.addMember(World.school, step.account, "reader")
                  : spaces.removeMember(World.school, step.account),
              ),
            )
            .pipe(Effect.orDie);

          return step.admitted ? "admitted" : "left the school";
        }

        case "Forget": {
          // A push stamped before the jump and committed after the copy below would go uncopied.
          yield* advance(Duration.zero);

          for (const each of devices) unseen.decided(each.id, yield* cards(each));
          yield* (yield* Calendar).skip(forgetAfter);
          const before = yield* world.server(Invariants.entries);

          const counts = yield* world
            .server(Effect.flatMap(DateTime.now, Compaction.forget))
            .pipe(Effect.orDie);

          const kept = new Set(
            (yield* world.server(Invariants.entries)).map(
              (entry) => `${entry.client_id} ${entry.mutation_id}`,
            ),
          );

          const now = yield* Clock.currentTimeMillis;

          forgotten.push(
            ...before.flatMap((entry) =>
              kept.has(`${entry.client_id} ${entry.mutation_id}`)
                ? []
                : [{ ...entry, forgotten_at: now }],
            ),
          );

          const waiting: Array<string> = [];

          for (const each of devices) {
            const commands = yield* each.sql(Outbox.pending).pipe(Effect.orDie);

            if (commands.length > 0) {
              waiting.push(
                `${each.id} waits for ${commands.map((command) => `#${command.mutationId}`).join(", ")}`,
              );
            }
          }

          return [`forgot ${counts.commands} commands`, ...waiting].join(", ");
        }

        case "Collect": {
          yield* advance(Duration.zero);

          yield* (yield* Calendar).skip(collectAfter);
          const oldest = (yield* Clock.currentTimeMillis) - Replaced.keepFor;

          for (const each of devices) {
            const gone = (yield* cards(each)).filter(({ at }) => at < oldest);
            unseen.decided(each.id, gone);
          }

          yield* backUp;

          return yield* world.server(Effect.flatMap(DateTime.now, Blobs.collect)).pipe(
            Effect.map(
              Option.match({
                onNone: () => "no bucket",
                onSome: ({ adopted, deleted }) => `deleted ${deleted} photos, adopted ${adopted}`,
              }),
            ),
            Effect.catchTags({
              "BlobStore.BucketUnavailable": (error) =>
                Effect.flatMap(world.server(MemoryBucket.Service), ({ down }) =>
                  down ? Effect.succeed("the bucket doesn't answer") : Effect.die(error),
                ),
            }),
            Effect.orDie,
          );
        }

        case "ServerBackup": {
          yield* backUp;

          return "backed up the server";
        }

        case "ServerRestore": {
          // The server stops after the work it was given, as a restarting server does.
          yield* advance(Duration.zero);
          yield* world.restoreServer;
          unseen.serverRestored();
          pulledFrom = world.frames().length;
          forgotten.splice(0, forgotten.length, ...forgottenAtBackup);
          newer.clear();

          for (const [key, row] of newerAtBackup) newer.set(key, row);

          const log = yield* world.server(Invariants.entries);
          restoredLog = Option.some(new Set(log.map(Invariants.entryId)));
          pulled.clear();

          for (const each of devices) {
            yield* dropLost(each, "server");
            underRestore.add(each.id);

            // What the restored log lists was sealed before the backup, though `Forget` may have
            // deleted it since.
            sealedBefore.set(
              each.id,
              yield* world.server(Invariants.sealedBy(clientIds.get(each.id) ?? new Set())),
            );
          }

          return "restored the server's backup";
        }

        case "Wait": {
          yield* advance(Duration.millis(step.millis));

          return "waited";
        }
      }
    });

    /** What must hold after every step. */
    const check = Effect.gen(function* () {
      const found: Array<Invariants.Violation> = [];
      const epoch = yield* world.server(SyncEpoch.current).pipe(Effect.orDie);
      const opened = new Map<World.DeviceId, Invariants.Opened>();

      for (const each of world.devices.values()) {
        const place = `device ${each.id}`;

        found.push(...(yield* each.sql(Invariants.replay(place, Planner.schema, each.account))));
        found.push(...(yield* each.sql(Invariants.gapless(place))));
        found.push(...(yield* each.sql(Invariants.cursors(place))));
        found.push(...(yield* each.sql(Invariants.oneTablePerId(place, encrypted))));
        opened.set(each.id, yield* each.sql(Invariants.deviceOpened(encrypted)));

        const now = yield* clientOf(each);
        const known = clients.get(each.id) ?? now;

        if (known.id !== now.id) {
          if (!renumberCalledFor(each.id, known)) {
            found.push(Invariants.newClient(place, known.id, now.id));
          }

          forgedIds.delete(each.id);
          resealedIds.delete(each.id);
        }

        noteClient(each.id, now);

        // The restore is behind the device once it took the new epoch and settled everything.
        if (underRestore.has(each.id)) {
          const meta = yield* each.sql(Outbox.meta).pipe(Effect.orDie);

          if (meta.syncEpoch === epoch && meta.lastMutationId === meta.settledMutationId) {
            underRestore.delete(each.id);
          }
        }

        // A device whose chain the server forked seals nothing more: any key it holds may be one no
        // other device opens (M5.35 seed 38).
        const refusal = yield* refusalOf(each);

        const sealed = yield* world.server(
          Invariants.sealedBy(clientIds.get(each.id) ?? new Set()),
        );

        if (forkedBefore.has(each.id) && Option.contains(refusal, "fork")) {
          found.push(
            ...Invariants.sealedWhile(
              place,
              "refuses the server's keys",
              sealedBefore.get(each.id),
              sealed,
            ),
          );
        }

        // Nor does one that rejoined the server's chain before the student's review renewed.
        const rejoined = yield* each.rejoined;

        if (rejoinedBefore.has(each.id) && rejoined) {
          found.push(
            ...Invariants.sealedWhile(
              place,
              "waits for the review",
              sealedBefore.get(each.id),
              sealed,
            ),
          );
        }

        sealedBefore.set(each.id, sealed);

        if (rejoined) rejoinedBefore.add(each.id);
        else rejoinedBefore.delete(each.id);

        if (Option.contains(refusal, "fork")) forkedBefore.add(each.id);
        else forkedBefore.delete(each.id);

        const held = yield* each.sql(Invariants.deviceHeld(encrypted));
        const server = yield* world.server(Invariants.serverHeld(each.account));
        const before = heldBefore.get(each.id);

        if (before !== undefined) {
          found.push(...Invariants.keptWhileWaiting(place, before, { device: held, server }));
        }

        heldBefore.set(each.id, { device: held.rows, server });
      }

      for (const account of World.accountIds) {
        found.push(
          ...(yield* world.server(
            Invariants.courseMembership(account, World.accounts[account], choice),
          )),
        );
      }

      found.push(...(yield* world.server(Invariants.plaintextInPostgres(tables))));
      found.push(...(yield* world.server(Invariants.newerKept([...newer.values()]))));
      found.push(...(yield* world.server(Invariants.padded)));

      // After the devices' reads, so every write they hold a row of is in the model.
      found.push(...(yield* world.server(model.refresh(forgotten))));

      for (const [on, read] of opened) {
        found.push(...Invariants.opened(`device ${on}`, read, model.explains));
      }

      for (const each of world.devices.values()) {
        found.push(...unseen.falseCards(each.id, yield* cards(each), model));

        if ((yield* each.sql(Outbox.waiting).pipe(Effect.orDie)) === 0) {
          unseen.settled(each.id, model);
        }
      }

      for (const leak of yield* world.server(Leaks.sealedRows).pipe(Effect.orDie)) {
        found.push({ invariant: "plaintext", place: leak.place, detail: leak.excerpt });
      }

      const { objects } = yield* world.server(MemoryBucket.Service);

      for (const [hash, { ct }] of objects) {
        if (objectsChecked.has(hash)) continue;
        objectsChecked.add(hash);

        if (Leaks.inBytes(ct)) {
          found.push({ invariant: "plaintext", place: "bucket", detail: `in the object ${hash}` });
        }
      }

      const frames = world.frames();

      for (const [index, frame] of frames.entries()) {
        if (index < framesChecked) continue;

        if (index >= pulledFrom && frame.direction === "down" && Predicate.isString(frame.data)) {
          const rows = pulled.get(frame.device) ?? new Set<string>();

          for (const row of Invariants.pulledIn(frame.data)) rows.add(row);
          pulled.set(frame.device, rows);
        }

        found.push(
          ...Invariants.plaintextIn(
            `frame ${frame.direction} device ${frame.device}`,
            Predicate.isString(frame.data) ? frame.data : new TextDecoder().decode(frame.data),
            Leaks.forms,
          ),
        );
      }

      framesChecked = frames.length;

      if (Option.isSome(restoredLog)) {
        found.push(
          ...(yield* world.server(
            Invariants.basesPulled(restoredLog.value, (clientId) => {
              const on = World.deviceIds.find((id) => clientIds.get(id)?.has(clientId) === true);

              return on === undefined
                ? { place: `client ${clientId}`, rows: new Set<string>() }
                : { place: `device ${on}`, rows: pulled.get(on) ?? new Set<string>() };
            }),
          )),
        );
      }

      const lines = world.serverLines();

      for (const line of lines.slice(linesChecked))
        found.push(...Invariants.plaintextIn("server log", line));

      linesChecked = lines.length;

      for (const each of world.devices.values()) {
        const logged = each.lines();

        for (const line of logged.slice(deviceLinesChecked.get(each.id) ?? 0)) {
          found.push(...Invariants.plaintextIn(`device ${each.id} log`, line, Leaks.forms));
        }

        deviceLinesChecked.set(each.id, logged.length);
      }

      found.push(...hung.splice(0), ...partial.splice(0));

      return found;
    });

    const devices = [...world.devices.values()];

    /**
     * Whether `on` keeps its sealed commands until the student acts: it refuses the server's keys,
     * whose chain doesn't hold its pin, or it rejoined that chain and waits for the review.
     */
    const keepsSealed = (on: World.Device) =>
      Effect.zipWith(refusedFor(on), on.rejoined, (refusal, rejoined) =>
        Option.isSome(refusal)
          ? Option.some(`pins a record the server's chain lacks (${refusal.value})`)
          : rejoined
            ? Option.some("waits for the review")
            : Option.none<string>(),
      );

    /**
     * Whether `on` has nothing to push, pull or wait for. A device that keeps its sealed commands
     * until the student acts is at rest once it is online and neither pushes nor pulls.
     */
    const resting = (on: World.Device) =>
      Effect.flatMap(keepsSealed(on), (why) =>
        Option.isSome(why)
          ? Effect.zipWith(on.online, on.syncing, (online, syncing) => online && !syncing)
          : on.idle,
      );

    const allIdle = Effect.map(Effect.forEach(devices, resting, { concurrency: 1 }), (idle) =>
      idle.every(Boolean),
    );

    /** The accounts' newest generations and due renewals, and which devices hold the newest key. */
    const keyState = Effect.gen(function* () {
      const held = yield* Effect.forEach(devices, holdsNewest, { concurrency: 1 });

      const accounts = World.accountIds.map(
        (account) => `${world.holding(account).keys.generation} ${world.due(account)}`,
      );

      return `${accounts.join(", ")}; ${held.join(", ")}`;
    });

    /** Every device idle, and the server ran nothing for `calmFor`. */
    const calm = stillIdle(allIdle);

    /** Lets every device work until the world is at rest, or breaks liveness. */
    const rest = Effect.fn("Simulation.rest")(function* (label: "settled" | "resumed") {
      if (!(yield* until(calm, restLimit, Duration.seconds(1)))) {
        for (const each of devices) {
          if (!(yield* resting(each))) {
            hung.push({ invariant: "liveness", place: `device ${each.id}`, detail: "never idle" });
          }
        }
      }

      yield* traceEvents;

      for (const each of devices) {
        const state = yield* syncing(each, Duration.zero);
        const refused = yield* each.sql(SyncClient.refusals.run()).pipe(Effect.orDie);
        const shown = refused.map((refusal) => `#${refusal.mutationId} ${refusal.reason._tag}`);
        const kept = (yield* cards(each)).map((card) => card.part.join(".") || "the note");
        const why = yield* keepsSealed(each);

        const notes = [
          state,
          ...(shown.length === 0 ? [] : [`refused ${shown.join(", ")}`]),
          ...(kept.length === 0 ? [] : [`keeps ${kept.join(" and ")}`]),
          ...Option.toArray(why),
        ];

        trace.push(`${label} ${each.id} ${notes.join(", ")}`);
      }
    });

    /** What must hold once the world is at rest. */
    const atRest = Effect.gen(function* () {
      const found: Array<Invariants.Violation> = [];

      // A device whose pin the account's chain lacks refuses the server's keys: its sealed rows
      // and the commands behind them wait for good, and it alone has to start over (M5.35).
      const refused = new Set<World.DeviceId>();

      for (const each of world.devices.values()) {
        const place = `device ${each.id}`;
        const refusal = yield* refusalOf(each);

        if (Option.contains(refusal, "behind") && (yield* unsent(each))) {
          found.push({
            invariant: "refusal",
            place,
            detail: "keeps a renewal the server would take back, and didn't send it",
          });
        } else if (Option.isSome(refusal)) refused.add(each.id);
        else if (!(yield* holdsNewest(each))) {
          found.push({
            invariant: "refusal",
            place,
            detail: "doesn't hold the newest key, though the server's chain holds its pin",
          });
        }
      }

      for (const each of world.devices.values()) {
        const place = `device ${each.id}`;
        const state = yield* each.sql(Invariants.settledState);
        const log = yield* world.server(Invariants.serverLog(state.meta.clientId, forgotten));

        // Neither a pull, a new client id nor a restore of the server touches what a device filed.
        const stands = (yield* refusedBy(each))
          .map(({ clientId }) => clientId)
          .filter((clientId) => clientId.startsWith("local:"))
          .sort()
          .join(", ");

        const expected = [...(filed.get(each.id) ?? [])].sort().join(", ");

        if (stands !== expected) {
          found.push({
            invariant: "filed",
            place,
            detail: `shows [${stands}], filed [${expected}]`,
          });
        }

        const own = `${state.meta.clientId} `;

        const dismissedHere = new Set(
          [...(dismissed.get(each.id) ?? [])].flatMap((key) =>
            key.startsWith(own) ? [Number(key.slice(own.length))] : [],
          ),
        );

        // One that rejoined the server's chain keeps them until the student's review renews.
        const keeps = new Set(
          refused.has(each.id) || (yield* each.rejoined)
            ? state.waiting.map((command) => command.mutationId)
            : [],
        );

        found.push(
          ...Invariants.nothingLost(
            place,
            state,
            log,
            dismissedHere,
            mayWriteNothing,
            emptySeals.get(each.id) ?? new Set(),
            keeps,
          ),
        );

        const mine = clientIds.get(each.id) ?? new Set<string>();

        // Until a device settles, what its commands took away isn't filed yet.
        if (keeps.size === 0) {
          const refusals = (yield* refusedBy(each)).map((refusal) => JSON.stringify(refusal.args));

          found.push(
            ...unseen.vanished(each.id, mine, yield* cards(each), refusals.join("\n"), model),
          );
        }

        found.push(
          ...(yield* world.server(
            Invariants.atMostOnce(place, made.get(each.id) ?? new Map(), mine, forgotten),
          )),
        );

        found.push(
          ...(yield* world.server(
            Invariants.confirmedOnServer(
              place,
              confirmed.get(each.id) ?? [],
              mine,
              forgotten,
              new Set(
                yield* Effect.forEach(yield* refusedBy(each), Invariants.commandKey, {
                  concurrency: 1,
                }),
              ),
            ),
          )),
        );

        found.push(
          ...Invariants.sameSpaces(
            place,
            yield* each.sql(Invariants.deviceSpaces),
            yield* world.server(Invariants.serverSpaces(each.account)),
          ),
        );

        found.push(
          ...Invariants.converged(
            place,
            yield* each.sql(Invariants.deviceRows(encrypted)),
            yield* world.server(Invariants.serverRows(each.account)),
          ),
        );

        if (refused.has(each.id)) continue;

        const files = yield* each.sql(Invariants.deviceFiles);
        const developed = new Map<string, string>();

        for (const { hash, key, ct } of files) {
          if (ct !== null) developed.set(hash, yield* world.develop(key, ct));
        }

        found.push(
          ...Invariants.photos(
            place,
            files,
            yield* world.server(Invariants.serverFiles(each.account)),
            developed,
            world.photos,
          ),
        );

        found.push(
          ...Invariants.sealedConverged(
            place,
            yield* each.sql(Invariants.deviceSealed),
            yield* world.server(Invariants.serverSealed(each.account, model.contentOf)),
          ),
        );
      }

      // Only devices read sealed rows, so the devices of one account compare what they opened.
      for (const account of World.accountIds) {
        const [first, ...others] = devices.filter(
          (each) => each.account === account && !refused.has(each.id),
        );

        if (first === undefined) continue;
        const shown = yield* first.sql(Invariants.openedRows(encrypted));

        for (const other of others) {
          found.push(
            ...Invariants.sameOpened(
              `devices ${first.id} and ${other.id}`,
              shown,
              yield* other.sql(Invariants.openedRows(encrypted)),
            ),
          );
        }
      }

      return found;
    });

    // A device's first sync is its first pull, which tells it the spaces it reads. Its first
    // backup follows, as a phone makes one the first night.
    for (const each of devices) {
      trace.push(`start ${each.id} ${yield* syncing(each)}`);
      yield* each.backup;
      unseen.backup(each.id);
      noteClient(each.id, yield* clientOf(each));
    }

    // The server's first backup follows the devices' first syncs.
    yield* world.backupServer;

    /** What ran over the wire and on the server, comparable across runs and databases. */
    const result = (): Result => ({
      trace,
      violations,
      faults,
      frames: world
        .frames()
        .map(
          (frame) =>
            `${frame.direction} ${frame.device} ${world.normalized(Predicate.isString(frame.data) ? frame.data : new TextDecoder().decode(frame.data))}`,
        ),
      lines: world.serverLines().map(world.normalized),
    });

    for (const [index, step] of workload.steps.entries()) {
      if (isPadding(step)) continue;
      // A command is known by the time it was made, so no two steps share one (`emptyDeletes`).
      yield* (yield* Calendar).skip(Duration.millis(1));
      const done = yield* apply(step);
      trace.push(`${index} ${yield* Effect.orDie(encodeStep(step))} ${done}`);
      yield* traceEvents;

      for (const violation of yield* check) violations.push({ ...violation, step: index });

      if (violations.length > 0) return result();
    }

    yield* bucketDown(false);

    // Every device back online at full speed, signed in and holding the newest key, however late.
    // What is armed stays armed, but a session no longer ends: nobody would sign in again.
    for (const each of devices) {
      yield* each.faults.setOffline(false);
      yield* each.faults.setLatency(Duration.zero);
      yield* world.sessions.disarm(each.id);

      if (yield* world.sessions.signIn(each.id)) trace.push(`sign in ${each.id}`);
    }

    // Each device sends again what a restore of the server took back, and one renews a key that is
    // due after that, until a pass changes nothing.
    for (let pass = 0; pass < reconcilePasses; pass++) {
      const before = yield* keyState;
      let acted = false;

      for (const each of devices) {
        const done = yield* reconcile(each);

        if (done === "nothing to do") continue;
        acted = true;
        trace.push(`reconcile ${each.id} ${done}`);
      }

      if (!acted) break;

      for (const each of devices) yield* syncing(each);

      if ((yield* keyState) === before) break;
    }

    // The student reviews the ways in on each device that rejoined the server's chain, however
    // late, once it holds the newest key and its spaces came back whole.
    for (const each of devices) {
      if (!(yield* each.rejoined)) continue;

      if (!(yield* holdsNewest(each))) {
        trace.push(`unlock ${each.id} ${describe(yield* each.unlock, () => "unlocked")}`);
      }

      yield* until(stillIdle(resting(each)), syncFor);
      trace.push(`review ${each.id} ${yield* renewOn(each, false)}`);

      for (const other of devices) yield* syncing(other);
    }

    for (const each of devices) {
      if (!(yield* holdsNewest(each))) {
        trace.push(`unlock ${each.id} ${describe(yield* each.unlock, () => "unlocked")}`);
      }
    }

    // Nothing pulls on a timer, so a device a poke missed stays behind and shows here.
    yield* rest("settled");

    for (const violation of [...(yield* check), ...(yield* atRest)]) {
      violations.push({ ...violation, step: "settled" });
    }

    if (violations.length > 0) return result();

    // Each app comes to the front once and runs a round, so a fault still armed fires.
    for (const each of devices) yield* each.resume;
    yield* rest("resumed");

    for (const violation of [...(yield* check), ...(yield* atRest)]) {
      violations.push({ ...violation, step: "resumed" });
    }

    return result();
  }).pipe(
    Effect.scoped,
    Random.withSeed(workload.seed),
    // Its warnings come after real time passes, so a loaded machine would log lines an idle one
    // doesn't.
    Effect.provide(
      Layer.provideMerge(calendar, TestClock.layer({ warningDelay: Duration.infinity })),
    ),
  ) satisfies Effect.Effect<Result, never, SqlClient.SqlClient | Listener.Service>;
