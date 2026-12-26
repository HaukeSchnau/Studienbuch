/**
 * How `prepare` starts on a database that may have been restored (ADR 0054), and repeats the deletions
 * the backup is too old to hold (ADR 0059), before any device may connect. It goes by the numbers the
 * list has and the database lacks, never by times. Every step converges, so a run that stops halfway
 * leaves the rest to the next one.
 */
import { School } from "@stu/core";
import { SyncEpoch } from "@stu/sync/server";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { AccountAddress } from "../auth/AccountAddress.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { DeletionList } from "./DeletionList.ts";
import { DeletionStore } from "./DeletionStore.ts";
import { RestoreCommand } from "./RestoreCommand.ts";

export * as DeletionRepeat from "./DeletionRepeat.ts";

/** Why the list tells nothing: this server has none, or its store or its marker doesn't answer. */
class Unread extends Schema.TaggedError<Unread, { readonly brand: unique symbol }>()(
  "DeletionRepeat.Unread",
  { reason: Schema.Literals(["off", "unavailable", "no marker", "not ours"]) },
) {}

const unavailable = () => Unread.make({ reason: "unavailable" });

/** The list, by its marker. */
const look = Effect.gen(function* () {
  const store = yield* DeletionStore.Service;

  if (Option.isNone(store)) return yield* Unread.make({ reason: "off" });
  const marker = yield* store.value.marker;

  if (Option.isNone(marker)) return yield* Unread.make({ reason: "no marker" });

  return { store: store.value, marker: marker.value };
}).pipe(
  Effect.catchTags({
    "S3.Unavailable": unavailable,
    "DeletionStore.NotOurs": () => Unread.make({ reason: "not ours" }),
  }),
);

type List = Effect.Success<typeof look>;

/** Notes numbers from the list as this database's own, their entries being out already. */
const know = Effect.fn("DeletionRepeat.know")(function* (id: string, at: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into listed_deletion (id, at) values (${id}::uuid, ${DateTime.toDateUtc(at)})
    on conflict (id) do nothing
  `;
});

/**
 * In the caller's transaction, takes `numbers` and the marker's time as this database's own, so that
 * it isn't behind the list any more.
 */
const catchUp = Effect.fn("DeletionRepeat.catchUp")(function* (
  marker: DeletionStore.Marker,
  numbers: DeletionStore.Marker["entries"],
) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.forEach(numbers, ({ id, at }) => know(id, at), { concurrency: 1, discard: true });

  yield* sql`
    update deletion_list set repeat_due = false,
      marked_at = greatest(marked_at, ${DateTime.toDateUtc(marker.at)}::timestamptz)
  `;
});

/**
 * Has `SyncEpoch` note a restore, also one that only the list shows, being ahead of this database.
 * Answers whether deletions wait to be repeated: noted in the same transaction, so that a run that
 * stops in between forgets neither.
 */
const notice = Effect.fn("DeletionRepeat.notice")(function* (
  heartbeat: Option.Option<DateTime.Utc>,
  list: Option.Option<List>,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`insert into deletion_list default values on conflict do nothing`;
      const { markedAt, repeatDue } = yield* DeletionList.standing;
      const empty = (yield* sql`select 1 from sync_epoch`).length === 0;

      const ahead = Option.exists(list, ({ marker }) => DeletionList.isAhead(marker, markedAt));

      // A server that ran on the copy already wrote heartbeats of its own, but never a marker. On a
      // backup's own server the last of both lie an hour apart, or two when an alert was due.
      const dataUntil =
        ahead &&
        Option.exists(Option.all([heartbeat, markedAt]), ([beat, marked]) =>
          DateTime.isGreaterThan(beat, DateTime.add(marked, { hours: 2 })),
        )
          ? markedAt
          : heartbeat;

      const restored = yield* SyncEpoch.start(dataUntil, ahead && !repeatDue && !empty);

      // An empty database is behind every list, and there is nothing in it to delete.
      if (empty && Option.isSome(list))
        yield* catchUp(list.value.marker, list.value.marker.entries);

      if (restored) yield* sql`update deletion_list set repeat_due = true`;

      return repeatDue || restored;
    }),
  );
});

/** Who a school deleted again says it was deleted by. */
const by = "prepare, after a restore";

/** Repeats one deletion, and answers what it counts as, if any. */
const again = Effect.fn("DeletionRepeat.again")(function* ({ at, entry }: DeletionStore.Listed) {
  switch (entry._tag) {
    case "Account": {
      const { account, schoolEnded } = entry;
      yield* Deletion.announcing(Deletion.run(account, { listed: false, schoolEnded, on: at }));

      return "accounts";
    }

    case "Part":
      yield* Deletion.partAgain(entry.account, School.Id.make(entry.school), {
        on: at,
        admittedBy: at,
      });

      return "parts";

    case "Address": {
      const outcome = yield* AccountAddress.removeAgain(
        entry.account,
        at,
        KeyStore.authSteps.openedBy,
      );

      return outcome === "gone" ? undefined : outcome === "kept" ? "addressesKept" : "addresses";
    }

    case "School":
      yield* SchoolExit.eraseAgain(School.Id.make(entry.school), entry.avvSignedOn, at, by);

      return "schools";
  }
});

/**
 * Schools first: the record of a school's end counts its accounts as the first deletion found them,
 * for the Löschbestätigung, and their own entries would have taken them away by then.
 */
const schoolsFirst = (one: DeletionStore.Listed, other: DeletionStore.Listed) =>
  Number(other.entry._tag === "School") - Number(one.entry._tag === "School");

/** Whether nothing speaks against the list, as `repeat` answers it. */
const isWhole = (doubts: Readonly<Record<string, boolean | number>>) =>
  Object.values(doubts).every((doubt) => doubt === false || doubt === 0);

/** Runs one repeat, so that a failing one stops no other, and answers whether it held. */
const attempt = <E, R>(
  effect: Effect.Effect<unknown, E, R>,
  about: Readonly<Record<string, string>>,
) =>
  effect.pipe(
    Effect.as(true),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("A deletion wasn't repeated, and the next run tries again").pipe(
          Effect.annotateLogs({ ...about, failure: Jobs.failureTag(cause) }),
        ),
        false,
      ),
    ),
  );

/**
 * Repeats every deletion the list has and the database lacks, each by its own entry, and finishes the
 * schools' deletions that the backup caught halfway. Answers what keeps that from being all of them
 * for sure.
 */
const repeat = Effect.fn("DeletionRepeat.repeat")(function* (
  { store, marker }: List,
  closed: Effect.Success<typeof SyncEpoch.closed>,
) {
  const now = yield* DateTime.now;
  const over = DeletionList.expired(now);
  const { ids } = yield* store.names;
  const { markedAt } = yield* DeletionList.standing;
  const known = yield* DeletionList.numbers;
  const here = new Set(known.map(({ id }) => id));

  const read = yield* Effect.forEach(
    [...ids].filter((id) => !here.has(id)),
    (id) =>
      store
        .get(id)
        .pipe(
          Effect.map(Option.map((listed) => ({ id, ...listed }))),
          Effect.catchTags({ "DeletionStore.NotOurs": () => Effect.succeedNone }),
        ),
    { concurrency: 8 },
  );

  const opened = Arr.getSomes(read);

  const found = opened.filter(({ at }) => DateTime.isGreaterThan(at, DeletionList.forgotten(now)));

  const counts = {
    accounts: 0,
    parts: 0,
    addresses: 0,
    addressesKept: 0,
    schools: 0,
  };

  const otherAgreements: Array<SchoolExit.OtherAgreement> = [];
  let failed = 0;

  for (const { id, ...listed } of found.toSorted(schoolsFirst)) {
    const held = yield* attempt(
      again(listed).pipe(
        Effect.flatMap((outcome) =>
          Effect.andThen(
            know(id, listed.at),
            Effect.sync(() => {
              if (outcome !== undefined) counts[outcome]++;
            }),
          ),
        ),
        Effect.catchTags({
          "SchoolExit.OtherAgreement": (other) =>
            Effect.sync(() => void otherAgreements.push(other)),
        }),
      ),
      { entry: id, kind: listed.entry._tag },
    );

    if (!held) failed++;
  }

  const named = new Map(
    [...marker.entries, ...known.filter(({ copied }) => copied)].map(({ id, at }) => [id, at]),
  );

  const doubts = {
    // This database had written a later marker, so later deletions may be missing.
    markerBeforeBackup: Option.exists(markedAt, (at) => DateTime.isLessThan(marker.at, at)),
    // Entries since the backup may have expired. Whoever opened the server knew.
    backupTooOld: Option.exists(
      closed,
      ({ dataUntil }) =>
        !Option.exists(dataUntil, (made) => DateTime.isGreaterThanOrEqualTo(made, over)),
    ),
    // Entries that the marker or this database names, in their time, and the list lacks.
    missing: [...named].filter(([id, at]) => DateTime.isGreaterThan(at, over) && !ids.has(id))
      .length,
    // Entries this server didn't seal under their name, or that just went.
    unreadable: read.length - opened.length,
    // Entries of an age at which this database would know them or they'd be gone, so somebody put
    // them back. They aren't repeated.
    putBack: opened.length - found.length,
    failed,
  };

  // The database was lost before these came to their end, so they have no entry. What is left of them
  // is decided now, as by the operator's next run, but only with every account's own entry repeated.
  // An opened server wrote its own marker, so nothing would show one that is missing.
  const unfinished = yield* SchoolExit.unfinished;
  const certain = Option.isSome(closed) && isWhole(doubts) && otherAgreements.length === 0;

  for (const school of certain ? unfinished : []) {
    if (yield* attempt(SchoolExit.erase(school, by), { school })) counts.schools++;
    else doubts.failed++;
  }

  yield* Effect.logWarning("Repeated the deletions made since the backup").pipe(
    Effect.annotateLogs({ ...counts, listMarkedAt: DateTime.formatIso(marker.at) }),
  );

  return { marker, doubts, otherAgreements, halfway: certain ? [] : unfinished };
});

/**
 * Runs `prepared` while no other `prepare` does: the host may repeat a deploy that still runs, and two
 * would delete the same school at once. A run that is killed drops the lock with its connection.
 */
const oneAtATime = <A, E, R>(prepared: Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const connection = yield* sql.reserve;
      const key = "hashtextextended('studienbuch.deletion-repeat', 0)";

      yield* Effect.acquireRelease(
        connection.executeRaw(`select pg_advisory_lock(${key})`, []),
        () => Effect.ignore(connection.executeRaw(`select pg_advisory_unlock(${key})`, [])),
      );

      return yield* prepared;
    }),
  );

/**
 * Starts on this copy of the database after the migrations, in `SyncEpoch.start`'s place. After a
 * restore it repeats the deletions since the backup. While it can't be sure of them all, it stops
 * `prepare`, unless an operator opened the server without the list: then it repeats what the list
 * still has once it can be read.
 */
export const start = Effect.gen(function* () {
  // Before the database: a server that still runs writes there first, so only a restored one is behind.
  const list = yield* Effect.result(look);
  const heartbeat = Option.fromNullishOr((yield* Jobs.lastRuns).get("heartbeat"));

  if (!(yield* notice(heartbeat, Result.getSuccess(list)))) {
    if (Result.isSuccess(list)) return;
    const { reason } = list.failure;

    return yield* reason === "off"
      ? Effect.logInfo("The list of deletions is off, because its keys aren't all set")
      : Effect.logWarning("The list of deletions can't be read").pipe(
          Effect.annotateLogs({ reason }),
        );
  }

  // `notice` just started on it.
  const closed = yield* Effect.orDie(SyncEpoch.closed);

  const repeated = yield* Effect.result(
    Effect.fromResult(list).pipe(
      Effect.flatMap((read) => repeat(read, closed)),
      Effect.catchTags({ "S3.Unavailable": unavailable }),
    ),
  );

  if (Result.isFailure(repeated)) {
    const { reason } = repeated.failure;

    yield* Effect.logError("The deletions since the backup weren't repeated").pipe(
      Effect.annotateLogs({ reason }),
    );

    return Option.isNone(closed) ? undefined : yield* RestoreCommand.refuseUnrepeated(false, []);
  }

  const { marker, otherAgreements, doubts, halfway } = repeated.success;
  const whole = isWhole(doubts);

  if (!whole || halfway.length > 0) {
    yield* Effect.logError("Not every deletion since the backup is repeated for sure").pipe(
      Effect.annotateLogs({ ...doubts, schoolsHalfway: halfway }),
    );
  }

  if (Option.isSome(closed) && !(whole && otherAgreements.length === 0)) {
    return yield* RestoreCommand.refuseUnrepeated(whole, otherAgreements);
  }

  if (otherAgreements.length > 0) yield* RestoreCommand.schoolsStay(otherAgreements);

  // An opened server's next deploy tries again what is left, entries that a corrected key may open
  // among it, and takes the rest as the operator did.
  if (doubts.failed + doubts.unreadable + otherAgreements.length + halfway.length > 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(catchUp(marker, []));
}).pipe(oneAtATime, Effect.withSpan("DeletionRepeat.start"));
