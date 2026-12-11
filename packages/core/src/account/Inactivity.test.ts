import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Inactivity } from "./Inactivity.ts";

describe("Inactivity", () => {
  it("deletes 13 months after the last day, on a shorter month's last day", () => {
    expect(
      ["2025-12-03", "2025-01-31", "2026-01-31", "2026-02-28"].map((day) =>
        CivilTime.format(Inactivity.deletionDay(Fixture.date(day))),
      ),
    ).toEqual(["2027-01-03", "2026-02-28", "2027-02-28", "2027-03-28"]);
  });

  it("warns a device from 30 days before the deletion, and says from the day after that it passed", () => {
    const lastDay = Fixture.date("2025-12-03");

    const shown = (today: string) =>
      Option.map(Inactivity.notice(lastDay, Fixture.date(today)), (notice) =>
        notice.passed ? "passed" : `coming on ${CivilTime.format(notice.deletion)}`,
      );

    expect(["2026-12-03", "2026-12-04", "2027-01-03", "2027-01-04"].map(shown)).toEqual([
      Option.none(),
      Option.some("coming on 2027-01-03"),
      Option.some("coming on 2027-01-03"),
      Option.some("passed"),
    ]);
  });

  it("dates an instant in the default zone, where midnight comes an hour before UTC's", () => {
    expect(
      [Date.UTC(2025, 11, 2, 22, 59), Date.UTC(2025, 11, 2, 23, 1)].map((at) =>
        CivilTime.format(Inactivity.dateAt(at)),
      ),
    ).toEqual(["2025-12-02", "2025-12-03"]);
  });
});
