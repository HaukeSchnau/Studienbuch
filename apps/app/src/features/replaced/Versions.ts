import type { Sync } from "@stu/sync";
import { type Replaced, SyncClient } from "@stu/sync/client";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

// The versions of an area's entries that a change on this device replaced unseen (ADR 0060).

export * as Versions from "./Versions.ts";

/** A replaced version, with the entry as it was with it. */
export interface Version<Row> {
  readonly key: Replaced.Key;
  /** When it was replaced, so a newer one of the same text has a card of its own. */
  readonly at: number;
  readonly row: Row;
}

/** What a card shows, and the versions its choices act on. */
export interface Shown {
  readonly versions: Arr.NonEmptyReadonlyArray<Pick<Version<unknown>, "key" | "at">>;
  readonly card: ReplacedVersion;
}

/**
 * The cards of `replaced`. Versions of one entry that show the same share one, as a homework's title
 * and description do once it is deleted: either brings all of it back.
 */
export const cards = <Row>(
  replaced: ReadonlyArray<Version<Row>>,
  card: (version: Version<Row>) => ReplacedVersion,
): ReadonlyArray<Shown> => {
  const shown: Array<Shown> = [];

  for (const version of replaced) {
    const made = card(version);

    const same = shown.findIndex(
      (each) => each.versions[0].key.id === version.key.id && Equal.equals(each.card, made),
    );

    const one = shown[same];

    if (one === undefined) shown.push({ versions: [version], card: made });
    else shown[same] = { ...one, versions: Arr.append(one.versions, version) };
  }

  return shown;
};

/** The replaced versions of `table`'s entries, oldest first. */
export const of = <T extends Sync.Any>(table: T) => {
  // `codec` is what parses a stored row of the table, and `Any` erases its fields' types.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  const decode = Schema.decodeUnknownEffect(table.codec as Schema.Codec<Sync.Row<T>, unknown>);

  return Effect.flatMap(SyncClient.replaced.run(), (kept) =>
    Effect.forEach(
      kept.filter((each) => each.table === table.name),
      ({ at, row, ...key }) => Effect.map(decode(row), (decoded) => ({ key, at, row: decoded })),
      { concurrency: 1 },
    ),
  );
};
