/**
 * The name a signed-in device gives itself in the notebook, such as "iPhone" or "Chrome auf
 * macOS", so "Geräte" on the student's other devices can tell them apart. It is encrypted, so the
 * server reads no phone's name; for a browser's session it can tell the same {@link ofBrowser}
 * from the session's user agent (ADR 0039).
 */
import { Ids, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Text } from "../text/Text.ts";
import { Notebook } from "./Notebook.ts";

export * as DeviceName from "./DeviceName.ts";

export const Name = Text.NonBlank.check(Schema.isMaxLength(80));

export type Name = typeof Name.Type;

/** One per session (`Devices.Device.id`), under {@link idOf}. Each device writes only its own. */
export const Row = Sync.table("DeviceName", {
  class: "encrypted",
  ids: "perKey",
  fields: { name: Name },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/** The id of the name of `session`'s device: `device-name:<session>`. */
export const idOf = (session: string) => Sync.idFor(Row, session);

/** Names the device of `session`, or renames it. */
export const set = Sync.mutator("deviceName.set", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, session: Ids.Id, name: Name }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("DeviceName.set")(function* ({ notebook, session, name }) {
    const tx = yield* Tx.Service;
    const id = idOf(session);
    const existing = yield* tx.get(Row, notebook, id);

    yield* Option.isNone(existing)
      ? tx.insert(Row, notebook, id, { name })
      : tx.patch(Row, notebook, id, { name });
  }),
});

// A browser names itself from the user agent the server sees anyway, so the operator console can
// print the same name for a browser's session.

/** The browser and system a user agent names, such as "Chrome auf macOS". */
export const ofBrowser = (userAgent: string, touch: boolean): string => {
  const has = (pattern: RegExp) => pattern.test(userAgent);

  // Each names the engines it builds on too, so the more specific ones come first.
  const browser = has(/Edg(A|iOS)?\//)
    ? "Edge"
    : has(/OPR\//)
      ? "Opera"
      : has(/SamsungBrowser\//)
        ? "Samsung Internet"
        : has(/Firefox\/|FxiOS\//)
          ? "Firefox"
          : has(/Chrome\/|CriOS\//)
            ? "Chrome"
            : has(/Safari\//)
              ? "Safari"
              : "Browser";

  // iPhones say "like Mac OS X", Android says "Linux", and an iPad asks for desktop pages as a Mac
  // with a touch screen.
  const system = has(/iPhone/)
    ? "iPhone"
    : has(/iPad/) || (has(/Macintosh/) && touch)
      ? "iPad"
      : has(/Android/)
        ? "Android"
        : has(/Macintosh/)
          ? "macOS"
          : has(/Windows/)
            ? "Windows"
            : has(/CrOS/)
              ? "ChromeOS"
              : has(/Linux/)
                ? "Linux"
                : undefined;

  return system === undefined ? browser : `${browser} auf ${system}`;
};
