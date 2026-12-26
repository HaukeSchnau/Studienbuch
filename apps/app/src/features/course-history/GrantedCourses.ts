import { Enrollment } from "@stu/core";
import { DeviceDatabase } from "@stu/sync/client";
import { and, eq, isNotNull } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Schema as Device } from "../../infra/sqlite/Schema.ts";

// The courses whose lessons the device may hold. The server grants them by each Kurswahl it confirmed
// (`Enrollment.courseMembership`), so one chosen offline has none yet.

export * as GrantedCourses from "./GrantedCourses.ts";

const decode = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      data: Schema.fromJsonString(Schema.Struct({ courseIds: Schema.Array(Schema.String) })),
    }),
  ),
);

/** The courses of the notebook's confirmed Kurswahlen. */
export const read = Effect.fn("GrantedCourses.read")(function* (notebook: string) {
  const db = yield* DeviceDatabase.make;

  const rows = yield* Effect.flatMap(
    db
      .select({ data: Device.base_row.data })
      .from(Device.base_row)
      .where(
        and(
          eq(Device.base_row.space, notebook),
          eq(Device.base_row.tbl, Enrollment.Row.name),
          isNotNull(Device.base_row.data),
        ),
      ),
    decode,
  );

  return new Set(rows.flatMap(({ data }) => data.courseIds));
});
