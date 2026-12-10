/**
 * A school's AVV (Auftragsverarbeitungsvertrag), the data processing agreement under which its
 * students may get its data. The record is the day the school signed it and the operator who set
 * that, nothing of the agreement itself. Until a day is on record, the console makes no codes for
 * the school and admits only the owner's own accounts (D114).
 */
import { CivilTime, type School } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { DemoSchool } from "../demo/DemoSchool.ts";

export * as ProcessingAgreement from "./ProcessingAgreement.ts";

export interface Recorded {
  /** The day the school signed, as `YYYY-MM-DD`. None after an operator cleared it. */
  readonly signedOn: string | null;
  readonly setBy: string;
  readonly setAt: Date;
}

/**
 * The school's record, if an operator ever set one. It stays shared-locked until the caller's
 * transaction ends, so a code or an admission it allows can't race a `clear`.
 */
export const recordOf = Effect.fn("ProcessingAgreement.recordOf")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  const [record] = yield* sql<Recorded>`
    select signed_on::text as "signedOn", set_by as "setBy", set_at as "setAt"
    from processing_agreement where school_id = ${school}
    for share
  `;

  return Option.fromUndefinedOr(record);
});

/**
 * Whether the school's students may get its data: its AVV is on record as signed, or it is the
 * demo school, whose data is invented.
 */
export const covers = Effect.fn("ProcessingAgreement.covers")(function* (school: School.Id) {
  if (school === DemoSchool.id) return true;

  return Option.exists(yield* recordOf(school), ({ signedOn }) => signedOn !== null);
});

/** Records the day the school signed its AVV, or with none clears it, and that `by` did. */
export const set = Effect.fn("ProcessingAgreement.set")(function* (
  school: School.Id,
  signedOn: Option.Option<CivilTime.PlainDate>,
  by: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.toDateUtc(yield* DateTime.now);
  const day = Option.getOrNull(Option.map(signedOn, CivilTime.format));

  yield* sql`
    insert into processing_agreement (school_id, signed_on, set_by, set_at)
    values (${school}, ${day}, ${by}, ${now})
    on conflict (school_id) do update
      set signed_on = excluded.signed_on, set_by = excluded.set_by, set_at = excluded.set_at
  `;
});
