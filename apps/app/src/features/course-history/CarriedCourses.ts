import { CourseOffering, Enrollment, type Term, type School } from "@stu/core";
import { DeviceDatabase, DeviceSchema } from "@stu/sync/client";
import type { Tx } from "@stu/sync";
import { and, eq, inArray } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { Schema as Device } from "../../infra/sqlite/Schema.ts";

// The courses a Halbjahr without a Kurswahl is read with, for the timetable, homework and Fehlzeiten.

export * as CarriedCourses from "./CarriedCourses.ts";

const decode = DeviceSchema.decodeView(CourseOffering.Row);

interface Held {
  readonly schoolId: School.Id;
  /** The choices to carry from, such as the Kurswahlen, or with their copies `CourseHistory.taken`. */
  readonly chosen: ReadonlyArray<Enrollment.Row>;
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
}

/**
 * `Enrollment.carried` from the school's offerings on the device. It reads those of the terms it is
 * about, and none where every term has its choice or `wanted` leaves out the ones that don't.
 */
export const read = Effect.fn("CarriedCourses.read")(function* (
  { schoolId, chosen, terms }: Held,
  wanted: (term: Term.Row) => boolean = () => true,
) {
  const following = Enrollment.following(chosen, terms).flatMap(({ term }) =>
    wanted(term.row) ? [term.id] : [],
  );

  if (following.length === 0) return [];

  const db = yield* DeviceDatabase.make;

  const offerings = yield* Effect.flatMap(
    db
      .select()
      .from(Device.CourseOffering)
      .where(
        and(
          eq(Device.CourseOffering.space, schoolId),
          inArray(Device.CourseOffering.termId, following),
        ),
      ),
    decode,
  );

  return Enrollment.carried(chosen, terms, offerings);
});
