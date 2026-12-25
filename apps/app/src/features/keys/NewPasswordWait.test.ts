import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { NewPasswordWait } from "./NewPasswordWait.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe("NewPasswordWait", () => {
  it("names the minute the new password counts from, by Germany's calendar day", () => {
    const says = (until: string, now: string) =>
      /ab ([^,]+, \S+ Uhr),/u.exec(NewPasswordWait.sentence("adds", at(until), at(now)))?.[1];

    assert.deepStrictEqual(
      [
        says("2026-12-26T13:30:00Z", "2026-12-25T13:30:00Z"),
        // A server that still refuses at 14:30:20 is named 14:31.
        says("2026-12-26T13:30:20Z", "2026-12-25T13:30:20Z"),
        says("2026-12-26T13:30:00Z", "2026-12-26T07:00:00Z"),
        // The device's clock runs two minutes ahead of the server's, past midnight.
        says("2026-12-25T22:59:00Z", "2026-12-25T23:01:00Z"),
        // Rounded up over midnight, it is the day after tomorrow.
        says("2026-12-26T22:59:30Z", "2026-12-25T22:59:30Z"),
        // 00:15 in Germany is still the day before in UTC.
        says("2026-12-25T23:15:00Z", "2026-12-25T10:00:00Z"),
      ],
      [
        "morgen, 14:30 Uhr",
        "morgen, 14:31 Uhr",
        "heute, 14:30 Uhr",
        "heute, 23:59 Uhr",
        "übermorgen, 00:00 Uhr",
        "morgen, 00:15 Uhr",
      ],
    );
  });
});
