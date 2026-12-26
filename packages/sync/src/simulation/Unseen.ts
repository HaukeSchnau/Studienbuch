/**
 * Whether a value a student never saw went without a trace, from what each device showed as they
 * acted and what the server stored, never from what the engine compared (`Replaced`). A restore of
 * the server ends the checks: commands then run again without what they saw (`Outbox.restore`).
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Replaced } from "../client/Replaced.ts";
import type { Invariants } from "./Invariants.ts";
import type { Model } from "./Model.ts";
import type { World } from "./World.ts";

export * as Unseen from "./Unseen.ts";

/** What a note holds of what its table keeps, and its photos. */
const Kept = Schema.Struct({
  title: Schema.String,
  signed: Schema.optional(Schema.String),
  attachments: Schema.optional(Schema.Array(Schema.Struct({ blob: Schema.String }))),
});

const decodeKept = Schema.decodeUnknownOption(Schema.fromJsonString(Kept));

export type Field = "title" | "signed" | `photo ${string}`;

/** The photo of blob `hash`, which a note holds or not. */
export const photo = (hash: string): Field => `photo ${hash}`;

/** The kept values in a note's JSON, by field. None for no note. */
const values = (json: string | null): ReadonlyMap<Field, string> => {
  const row = json === null ? undefined : Option.getOrUndefined(decodeKept(json));

  if (row === undefined) return new Map();
  const { title, signed, attachments = [] } = row;

  return new Map<Field, string>([
    ["title", title],
    ...(signed === undefined ? [] : [["signed", signed] as const]),
    ...attachments.map(({ blob }) => [photo(blob), blob] as const),
  ]);
};

/** A command that may take a kept value away, and the note as the device showed it before. */
interface Act {
  readonly note: string;
  /** The field it writes, or `all` for a delete and for a restored entry. */
  readonly on: Field | "all";
  readonly before: ReadonlyArray<string>;
  /** The same, and what a pull may have brought while the command was on its way in. */
  readonly around: ReadonlySet<string>;
  /** The signature it put on the note, which the server never sees where another came first. */
  readonly signs: string | undefined;
  /** The history's last write once the device had nothing waiting any more. */
  readonly settledAt: number | undefined;
}

/** What the run knows of one device's student. */
interface Memory {
  readonly acts: ReadonlyArray<Act>;
  /** The values they let go, or that their card held as 91 days passed, and photos taken back. */
  readonly decided: ReadonlySet<string>;
  /** What whole notes they took back held. What the note had no room for is on a card of its own. */
  readonly restored: ReadonlySet<string>;
}

const nothing: Memory = { acts: [], decided: new Set(), restored: new Set() };

/** The values a card stands for. */
const shown = (card: Replaced.Kept) => {
  const [field] = card.part;

  return [...values(JSON.stringify(card.row))].flatMap(([name, value]) =>
    field === undefined || field === name ? [value] : [],
  );
};

const photosIn = (card: Replaced.Kept) =>
  [...values(JSON.stringify(card.row))].flatMap(([name, value]) =>
    name.startsWith("photo ") ? [value] : [],
  );

export const make = () => {
  const memories = new Map<World.DeviceId, Memory>();
  const backups = new Map<World.DeviceId, Array<Memory>>();
  /** The last write of the history as each device's database came back from a backup. */
  const restoredAt = new Map<World.DeviceId, number>();
  let serverRestored = false;

  const memory = (on: World.DeviceId) => memories.get(on) ?? nothing;

  const covers = (act: Act, note: string, field: Field) =>
    act.note === note && (act.on === "all" || act.on === field);

  return {
    /**
     * A command of `on` that wrote, with the note's JSON as it was shown right before, and as it was
     * shown and pulled right after.
     */
    acted: (
      on: World.DeviceId,
      act: Pick<Act, "note" | "on"> & { readonly signs?: string },
      before: string | null,
      after: { readonly shown: string | null; readonly pulled: string | null },
    ) => {
      const was = [...values(before).values()];
      const around = new Set([...was, ...values(after.pulled).values()]);
      // Signing a note that shows a signature does nothing, which the student sees.
      const signs = values(after.shown).get("signed") === act.signs ? act.signs : undefined;
      const known = memory(on);
      const next = { ...act, signs, before: was, around, settledAt: undefined };
      memories.set(on, { ...known, acts: [...known.acts, next] });
    },

    /** The server took everything `on` did so far. */
    settled: (on: World.DeviceId, model: Model.Model) => {
      const known = memory(on);
      const last = model.writes().at(-1)?.seq ?? 0;
      const acts = known.acts.map((act) => ({ ...act, settledAt: act.settledAt ?? last }));
      memories.set(on, { ...known, acts });
    },

    /**
     * The student of `on` took `card` back. Its texts and signatures have to arrive somewhere, but
     * the server may have deleted its photos meanwhile.
     */
    takenBack: (on: World.DeviceId, card: Replaced.Kept) => {
      if (card.part.length > 0) return;
      const known = memory(on);

      memories.set(on, {
        ...known,
        decided: new Set([...known.decided, ...photosIn(card)]),
        restored: new Set([...known.restored, ...shown(card)]),
      });
    },

    /** The student of `on` let go what `cards` hold, or they went by themselves. */
    decided: (on: World.DeviceId, cards: ReadonlyArray<Replaced.Kept>) => {
      const known = memory(on);
      memories.set(on, {
        ...known,
        decided: new Set([...known.decided, ...cards.flatMap(shown)]),
      });
    },

    backup: (on: World.DeviceId) => {
      backups.set(on, [...(backups.get(on) ?? []), memory(on)]);
    },

    /** The device's database came back from its last backup, or the one `earlier` ones before. */
    restored: (on: World.DeviceId, earlier: number, model: Model.Model) => {
      memories.set(on, backups.get(on)?.at(-1 - earlier) ?? nothing);
      restoredAt.set(on, model.writes().at(-1)?.seq ?? 0);
    },

    serverRestored: () => {
      serverRestored = true;
    },

    /** A card stands only for a value its student had not seen as they acted. */
    falseCards: (
      on: World.DeviceId,
      cards: ReadonlyArray<Replaced.Kept>,
      model: Model.Model,
    ): ReadonlyArray<Invariants.Violation> => {
      if (serverRestored) return [];
      const { acts } = memory(on);

      return cards.flatMap((card) => {
        const [field] = card.part;

        const unseen = [...values(JSON.stringify(card.row))].some(([name, value]) => {
          if (field !== undefined && field !== name) return false;
          const own = acts.findIndex((act) => act.signs === value);

          // A signature of this device's own: unless the student then deleted the note with it.
          if (own !== -1) {
            return !acts
              .slice(own + 1)
              .some((act) => act.note === card.id && act.on === "all" && act.around.has(value));
          }

          const since = model
            .writes()
            .find((write) => write.id === card.id && values(write.note).get(name) === value)?.seq;

          // What had settled before the value existed didn't take it away.
          return acts.some(
            (act) =>
              covers(act, card.id, name) &&
              !act.before.includes(value) &&
              (act.settledAt ?? Infinity) >= (since ?? 0),
          );
        });

        return unseen
          ? []
          : [
              {
                invariant: "false-card" as const,
                place: `device ${on}`,
                detail: `${card.id} ${card.part.join(".")}: the student saw ${shown(card).join(", ")}`,
              },
            ];
      });
    },

    /**
     * Each value a write of `on` took from a note is one its student saw, or stands on a card there,
     * or they decided about it, or it came back. So is each signature of `on` the server never took.
     * `refused` holds the arguments of the commands the device shows as refused.
     */
    vanished: (
      on: World.DeviceId,
      clients: ReadonlySet<string>,
      cards: ReadonlyArray<Replaced.Kept>,
      refused: string,
      model: Model.Model,
    ): ReadonlyArray<Invariants.Violation> => {
      if (serverRestored) return [];
      const { acts, decided, restored } = memory(on);
      const since = restoredAt.get(on) ?? 0;
      const held = new Set(cards.flatMap(shown));
      const found: Array<Invariants.Violation> = [];

      const violation = (note: string, value: string, detail: string) => {
        found.push({
          invariant: "vanished",
          place: `device ${on}`,
          detail: `${note}: ${value} ${detail}`,
        });
      };

      /** Whether a card holds or held it. */
      const kept = (value: string) => held.has(value) || decided.has(value);

      const seen = (note: string, field: Field, value: string) =>
        refused.includes(value) ||
        acts.some((act) => covers(act, note, field) && act.around.has(value));

      const notes = new Map<string, Array<Model.Write>>();

      for (const write of model.writes()) {
        const key = `${write.space} ${write.id}`;
        notes.set(key, [...(notes.get(key) ?? []), write]);
      }

      for (const history of notes.values()) {
        /** What `on` took away unseen, oldest first. */
        const taken: Array<{
          readonly seq: number;
          readonly part: string;
          readonly field: string;
          readonly value: string;
        }> = [];

        const [first] = history;

        if (first === undefined) continue;

        for (const [index, write] of history.entries()) {
          const was = values(history[index - 1]?.note ?? null);
          const now = values(write.note);

          if (write.seq <= since || write.client === null || !clients.has(write.client)) continue;

          for (const [field, value] of was) {
            if (now.get(field) === value) continue;

            const back = history
              .slice(index + 1)
              .some((later) => values(later.note).get(field) === value);

            if (back || seen(first.id, field, value)) continue;
            taken.push({ seq: write.seq, part: write.note === null ? "all" : field, field, value });
          }
        }

        // A card gives way to the next one of its part, which has to be there in turn.
        for (const { seq, part, field, value } of taken) {
          const parts = restored.has(value) ? [part, field] : [part];
          const gaveWay = taken.some((each) => each.seq > seq && parts.includes(each.part));

          if (!kept(value) && !gaveWay) violation(first.id, value, "was replaced unseen");
        }
      }

      const reached = (note: string, signs: string) =>
        model
          .writes()
          .some((write) => write.id === note && values(write.note).get("signed") === signs);

      for (const [index, { note, signs }] of acts.entries()) {
        if (signs === undefined || kept(signs) || refused.includes(signs)) continue;

        // The student deleted the note with it, or a later signature that didn't get through either
        // took its card, and has to be on one in turn.
        const gone = acts
          .slice(index + 1)
          .some(
            (act) =>
              act.note === note &&
              ((act.on === "all" && act.around.has(signs)) ||
                (act.signs !== undefined && !reached(note, act.signs))),
          );

        if (!gone && !reached(note, signs)) {
          violation(note, signs, "was signed here and never kept");
        }
      }

      return found;
    },
  };
};

export type Unseen = ReturnType<typeof make>;
