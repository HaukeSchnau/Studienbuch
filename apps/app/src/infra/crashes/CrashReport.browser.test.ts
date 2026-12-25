import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";

import { CrashReport } from "./CrashReport.ts";
import { CrashServerTesting } from "./CrashServerTesting.ts";

const at = (stack: string) =>
  CrashReport.of("js-error", Object.assign(new Error("x"), { stack }), [], 0).frames.map(
    ({ file, line, col }) => `${file}:${line}:${col}`,
  );

const { origin } = window.location;

// The browser reads the web's half of `bundleFile`; a phone calls its one file `bundle`.
describe("CrashReport.of", () => {
  it("reads the places of each engine's stack, in scripts this page loaded and nothing else", async () => {
    const entry = await CrashServerTesting.loaded("index");
    const other = entry.replace("index", "Quendolin");
    const name = /[0-9a-f]{32}/u.exec(entry)?.[0];
    const engine = String(new Error("quoted").stack).includes("quoted") ? "v8" : "firefox";

    const stacks = {
      v8: [
        "TypeError: x",
        `    at pushOnce (${entry}:1:48213)`,
        `    at async Object.run [as send] (${entry}:2:5)`,
        `    at new Quendolin (${entry}:3:1)`,
        `    at ${entry}:4:9`,
        `    at Quendolin Amselreuter (${entry}:5:1)`,
        `    at open (${origin}/app/noten/nb-quendolin:6:1)`,
        `    at run (${other}:7:1)`,
        "    at track (chrome-extension://abcdef/content.js:8:1)",
        "    at Array.map (<anonymous>)",
      ],
      firefox: [
        `pushOnce@${entry}:1:48213`,
        `run@${entry}:2:5`,
        `Quendolin@${entry}:3:1`,
        `@${entry}:4:9`,
        `Quendolin/<@${entry}:5:1`,
        `open@${origin}/app/noten/nb-quendolin:6:1`,
        `run@${other}:7:1`,
        "track@moz-extension://abcdef/content.js:8:1",
        "map@[native code]",
      ],
    };

    expect(at(stacks[engine].join("\n"))).toEqual([
      `${name}:1:48213`,
      `${name}:2:5`,
      `${name}:3:1`,
      `${name}:4:9`,
      `${name}:5:1`,
    ]);
  });

  it("names an error by its class or a platform's name, and by nothing set at run time", () => {
    class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
      "Test.Refused",
      { reason: Schema.String },
    ) {}

    const named = (error: Error, name: string) => Object.assign(error, { name });
    const inherits = (name: string): Error => Object.create(named(new Error("x"), name));

    const tags = [
      new TypeError("x"),
      Refused.make({ reason: "Quendolin" }),
      SqlError.SqlError.make({
        reason: SqlError.UnknownError.make({ cause: "Quendolin", message: "Quendolin" }),
      }),
      new DOMException("x", "QuotaExceededError"),
      named(new RangeError("x"), "Quendolin"),
      named(new Error("x"), "Quendolin"),
      named(new Error("x"), "Quendolin.Amselreuter"),
      inherits("Quendolin"),
      inherits("Quendolin.Amselreuter"),
      new DOMException("x", "Quendolin"),
      { name: "TypeError" },
      "Quendolin",
      null,
    ].map((thrown) => CrashReport.of("rejection", thrown, [], 0).tag);

    expect(tags).toEqual([
      "TypeError",
      "Test.Refused",
      "SqlError",
      "QuotaExceededError",
      "RangeError",
      ...Array.from({ length: 8 }, () => "Error"),
    ]);
  });
});
