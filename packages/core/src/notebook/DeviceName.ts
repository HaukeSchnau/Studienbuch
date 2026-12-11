/**
 * The name a signed-in device gives itself in the notebook, such as "iPhone" or "Chrome auf
 * macOS", so "Geräte" on the student's other devices can tell them apart. It is encrypted, so the
 * server knows a device only by its session's id and times (ADR 0033).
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
