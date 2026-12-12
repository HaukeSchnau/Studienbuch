/**
 * The day Studienbuch ends at the school, once the school has given notice: the day its data is
 * deleted. One row in the School space under the school's id, which only the server writes. It is
 * a table of its own because every publish rewrites the whole School row.
 */
import { Sync } from "@stu/sync";
import { CivilTime } from "../civil-time/CivilTime.ts";

export * as SchoolEnd from "./SchoolEnd.ts";

export const Row = Sync.table("SchoolEnd", {
  class: "readable",
  fields: {
    endsOn: CivilTime.PlainDate,
  },
});

export type Row = Sync.Row<typeof Row>;
