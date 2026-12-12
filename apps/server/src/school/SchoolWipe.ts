/**
 * `console school wipe`: on the day a school signs its AVV, deletes everything its spaces published
 * before and every WebUntis read its import stored (D114, docs/operations/signing-day.md). Devices
 * drop the rows at their next sync, and the import starts over. Accounts, notebooks, enrollments,
 * memberships, codes and the AVV record stay.
 */
import { Course, type School, Studienbuch } from "@stu/core";
import { Sync, Tx } from "@stu/sync";
import { SyncServer, SyncWriter } from "@stu/sync/server";
import * as Arr from "effect/Array";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ImportRun } from "../import/ImportRun.ts";
import { SourceStore } from "../import/source/SourceStore.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { Schools } from "./Schools.ts";

export * as SchoolWipe from "./SchoolWipe.ts";

/**
 * The live rows of a school's spaces (how many spaces, and the rows by table), and how many
 * versions of its WebUntis reads the import's store holds.
 */
export interface Counted {
  readonly spaces: number;
  readonly rows: { readonly [table: string]: number };
  readonly reads: number;
}

/** What a wipe deleted, and whether the school's import starts over. */
export interface Wiped extends Counted {
  readonly restarted: boolean;
}

/** The school's spaces hold readable tables only, since only the server writes them. */
const tables = new Map<string, Sync.Readable>(
  Studienbuch.tables.flatMap((table) => (Sync.isReadable(table) ? [[table.name, table]] : [])),
);

/** The school's own space and its course spaces, in id order, as a publish locks them. */
export const spacesOf = Effect.fn("SchoolWipe.spacesOf")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  const spaces = yield* sql<{ readonly id: string }>`
    select id from space
    where id = ${school} or (parent_id = ${school} and kind = ${Course.Space.name})
    order by id
  `;

  return spaces.map(({ id }) => id);
});

const liveRows = Effect.fn("SchoolWipe.liveRows")(function* (spaces: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly space: string; readonly tbl: string; readonly id: string }>`
    select space_id as space, tbl, id from sync_row
    where space_id = any(${spaces}) and data is not null
    order by space_id, tbl, id
  `;
});

const counted = (
  spaces: ReadonlyArray<string>,
  rows: ReadonlyArray<{ readonly tbl: string }>,
  reads: number,
): Counted => ({
  spaces: spaces.length,
  reads,
  rows: Object.fromEntries(
    Object.entries(Arr.groupBy(rows, ({ tbl }) => tbl))
      .map(([table, of]) => [table, of.length] as const)
      .toSorted(([a], [b]) => a.localeCompare(b)),
  ),
});

/** What a wipe of the school would delete now. */
export const count = Effect.fn("SchoolWipe.count")(function* (school: School.Id) {
  const spaces = yield* spacesOf(school);

  return counted(spaces, yield* liveRows(spaces), yield* SourceStore.count(school));
});

/** Tombstones every row of `rows` in `space` in one write, so they share one version. */
const removeAll = Effect.fn("SchoolWipe.removeAll")(function* (
  space: string,
  rows: ReadonlyArray<{ readonly tbl: string; readonly id: string }>,
) {
  const writer = yield* SyncWriter.Service;

  const located = yield* Effect.forEach(
    rows,
    ({ tbl, id }) => {
      const table = tables.get(tbl);

      return table === undefined
        ? Effect.die(`The space ${space} holds rows of ${tbl}, which the schema lacks`)
        : Effect.succeed({ table, id });
    },
    { concurrency: 1 },
  );

  yield* writer.write(
    space,
    Arr.dedupe(located.map(({ table }) => table)),
    Effect.flatMap(Tx.Service, (tx) =>
      Effect.forEach(located, ({ table, id }) => tx.remove(table, space, id), {
        concurrency: 1,
        discard: true,
      }),
    ),
  );
});

/**
 * Deletes every row of the school's spaces and every version of its WebUntis reads, and starts its
 * import over, in one transaction, taking the import's row before the school's lock as a publish
 * does. It refuses with `Lease.Busy` while a run reads, and with `SchoolExit.Recorded` once an exit
 * is on record, whose `SchoolEnd` it would remove.
 */
export const wipe = Effect.fn("SchoolWipe.wipe")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const restarted = yield* ImportRun.startOver(school);

      yield* Schools.holdSpaces(school, "update");
      yield* SchoolExit.refuseRecorded(school);

      const spaces = yield* spacesOf(school);
      const rows = yield* liveRows(spaces);

      for (const [space, ofSpace] of Object.entries(Arr.groupBy(rows, (row) => row.space))) {
        // The rows came out of the database, which their tables' checks let in.
        yield* removeAll(space, ofSpace).pipe(Effect.orDie);
      }

      const reads = yield* SourceStore.removeAll(school);

      return { ...counted(spaces, rows, reads), restarted } satisfies Wiped;
    }),
  );
});

/** Without `--confirm`, the wipe only counts. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("SchoolWipe.NotConfirmed", { school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `Nothing was deleted. To delete these rows and reads of ${this.school}, run the wipe again with --confirm.`;
  }
}

/** A run of the school's import reads now and may still publish. */
export class ImportReading extends Schema.TaggedError<
  ImportReading,
  { readonly brand: unique symbol }
>()("SchoolWipe.ImportReading", { school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `Nothing was deleted: a run of ${this.school}'s import reads now and may still publish. Wipe once it ends, within five minutes.`;
  }
}

const described = (school: School.Id, { spaces, rows, reads }: Counted) => {
  const total = Object.values(rows).reduce((sum, each) => sum + each, 0);

  const tablesLine = Object.entries(rows)
    .map(([table, each]) => `${table} ${each}`)
    .join(", ");

  return `${total} rows in ${school}'s School space and ${spaces - 1} course spaces${total === 0 ? "" : ` (${tablesLine})`}, and ${reads} versions of its WebUntis reads in the import's store`;
};

const run = Effect.fn("SchoolWipe.run")(
  function* (options: { readonly school: string; readonly confirm: boolean }) {
    const school = yield* Schools.idOf(options.school);

    if (!options.confirm) {
      yield* Console.log(`A wipe deletes ${described(school, yield* count(school))}.`);

      return yield* NotConfirmed.make({ school });
    }

    const wiped = yield* wipe(school).pipe(
      Effect.catchTags({ "Lease.Busy": () => ImportReading.make({ school }) }),
    );

    yield* Console.log(
      [
        `Deleted ${described(school, wiped)}. Devices drop the rows at their next sync.`,
        wiped.restarted
          ? `The import starts over: its next nightly run publishes ${school} from a fresh snapshot.`
          : `${school} has no import, so nothing publishes it again by itself.`,
      ].join("\n"),
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

/** `console school wipe`, beside the exit in `SchoolCommand`. */
export const command = Command.make(
  "wipe",
  {
    school: Flag.String("school").pipe(
      Flag.withDescription("The school's id, such as igs-lilienthal"),
    ),
    confirm: Flag.Boolean("confirm").pipe(
      Flag.withDescription("Deletes the rows and reads. Without it, the wipe only counts them"),
      Flag.withDefault(false),
    ),
  },
  run,
).pipe(
  Command.withDescription(
    "Deletes every row of the school's School and course spaces, which devices drop at their next sync, and every WebUntis read its import stored, and starts its import over, so the next nightly run publishes it afresh. Accounts, notebooks, enrollments, memberships, codes and the AVV record stay. A signing-day step (docs/operations/signing-day.md)",
  ),
);
