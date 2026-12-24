import { CivilTime, Notebook, School, SchoolEnd } from "@stu/core";
import { DeviceDatabase, DeviceSchema, SyncQuery } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { Schema as Device } from "../../infra/sqlite/Schema.ts";

// The rows of the school the app shows: the one of the account's first notebook. An account at two
// schools works on the server only, so the app names that school alone, and so does its end.

export * as NotebookSchool from "./NotebookSchool.ts";

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  school: DeviceSchema.decodeView(School.Row),
  end: DeviceSchema.decodeView(SchoolEnd.Row),
};

export interface Held {
  /** The school's row, which holds its time zone. */
  readonly school: Option.Option<School.Row>;
  /** The day Studienbuch ends at the school, once the school has given notice (`SchoolEnd`). */
  readonly endsOn: Option.Option<CivilTime.PlainDate>;
}

export const read = Effect.fn("NotebookSchool.read")(function* () {
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);
  const schools = yield* Effect.flatMap(db.select().from(Device.School), decode.school);
  const ends = yield* Effect.flatMap(db.select().from(Device.SchoolEnd), decode.end);
  const ofSchool = (row: { readonly space: string }) => row.space === notebook?.schoolId;

  return {
    school: Option.fromNullishOr(schools.find(ofSchool)),
    endsOn: Option.map(Option.fromNullishOr(ends.find(ofSchool)), (row) => row.endsOn),
  } satisfies Held;
});

export const query = SyncQuery.read({
  tables: [Notebook.Row, School.Row, SchoolEnd.Row],
  run: () => read().pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** Where the school's end stands on a day. */
export interface Ending {
  readonly endsOn: CivilTime.PlainDate;
  /** The day has come, so the server may delete the school's data at any moment. */
  readonly passed: boolean;
}

/** The school's end as it stands on `today`, `None` while the school hasn't given notice. */
export const ending = (
  endsOn: Option.Option<CivilTime.PlainDate>,
  today: CivilTime.PlainDate,
): Option.Option<Ending> =>
  Option.map(endsOn, (day) => ({ endsOn: day, passed: CivilTime.order(today, day) >= 0 }));

/** Whether the school's end has come at the school now, read from the device's database. */
export const ended = Effect.gen(function* () {
  const { school, endsOn } = yield* read();
  const today = School.today(Option.getOrUndefined(school), yield* Clock.currentTimeMillis);

  return Option.exists(ending(endsOn, today), (now) => now.passed);
});
