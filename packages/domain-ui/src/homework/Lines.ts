/**
 * The lines of homework on the blue, on the Übersicht's panel and on its own page, and how they come
 * and go. A homework that is ticked keeps its line for a moment, so the student sees it done and can
 * take it back, before the line closes. Only then does it show up under "Erledigt".
 */
import type { CivilTime } from "@stu/core";
import * as Data from "effect/Data";
import * as Equal from "effect/Equal";

import { HomeworkItem } from "./HomeworkItem.ts";

export * as Lines from "./Lines.ts";

/** What a list shows: the open homework alone, or its page's groups with what is done. */
export type Scope = "open" | "all";

export type Line = Data.TaggedEnum<{
  Heading: { readonly group: HomeworkItem.Group };
  Row: { readonly group: HomeworkItem.Group; readonly source: HomeworkItem.Source };
  /** The last open one was done while the list was on screen. `mine`: by a tap on this list. */
  AllDone: { readonly mine: boolean };
  /** Nothing was open when the list appeared. `ever`: `State`'s. */
  NothingOpen: { readonly ever: boolean };
}>;

export const Line = Data.taggedEnum<Line>();

/** A line on screen. It `arrives` in a list already there, and `leaves` before it is gone. */
export interface Shown {
  readonly line: Line;
  readonly motion: "none" | "arrives" | "leaves";
}

/** A homework has one line while it is open and another once it is done. */
export const keyOf: (line: Line) => string = Line.$match({
  Heading: ({ group }) => group,
  Row: ({ source }) => `${source.doneOn === undefined ? "open" : "done"} ${source.id}`,
  AllDone: ({ _tag }) => _tag,
  NothingOpen: ({ _tag }) => _tag,
});

/** Who looks at the list. */
export interface Seen {
  /** Its screen and the app are in front. */
  readonly visible: boolean;
  /** VoiceOver or TalkBack is on. */
  readonly reader: boolean;
}

export interface State {
  readonly scope: Scope;
  readonly seen: Seen;
  readonly shown: ReadonlyArray<Shown & { readonly key: string }>;
  /** The homework whose box was tapped on this list. */
  readonly mine: ReadonlySet<string>;
  readonly homework: ReadonlyArray<HomeworkItem.Source> | undefined;
  /** The student has entered homework before, also one that is deleted by now. */
  readonly ever: boolean;
  readonly today: CivilTime.PlainDate | undefined;
}

export const initial = (scope: Scope, seen: Seen): State => ({
  scope,
  seen,
  shown: [],
  mine: new Set(),
  homework: undefined,
  ever: false,
  today: undefined,
});

/**
 * The homework as it is now and who looks at it, for the first time or after a change. `undefined`
 * forgets all of it, as when the notebook locks. With a screen reader on, ticked rows are gone at
 * once when the student leaves or comes back: nobody stands on them, and timers may stop meanwhile.
 * `ever` is what the device remembers beside `homework`.
 */
export const read = (
  state: State,
  homework: ReadonlyArray<HomeworkItem.Source> | undefined,
  today: CivilTime.PlainDate,
  seen = state.seen,
  ever = false,
): State => {
  if (homework === undefined) return initial(state.scope, seen);

  const shown =
    seen.reader && seen.visible !== state.seen.visible
      ? state.shown.filter(({ key, line }) => key === keyOf(line))
      : state.shown;

  return lay(
    {
      ...state,
      homework,
      ever: state.ever || ever || homework.length > 0,
      today,
      seen,
      shown,
    },
    state.homework === undefined,
  );
};

/**
 * `read`, once there is something new, else the same state. Behind another screen, such as the sheet a
 * new homework comes from, the lines wait, so the student sees them move. The first ones don't, nor
 * those of a notebook that locks, nor with a screen reader on, which finds them in their places.
 */
export const follow = (
  state: State,
  homework: ReadonlyArray<HomeworkItem.Source> | undefined,
  today: CivilTime.PlainDate,
  seen: Seen,
  ever = false,
): State => {
  const waits =
    !seen.visible && !seen.reader && homework !== undefined && state.homework !== undefined;

  const next = waits ? state.homework : homework;
  const day = waits && state.today !== undefined ? state.today : today;

  return next === state.homework &&
    (next === undefined || day === state.today) &&
    Equal.equals(seen, state.seen)
    ? state
    : read(state, next, day, seen, waits ? state.ever : ever);
};

/**
 * With a screen reader on, a ticked row keeps its place and the reader stays on its box, where a
 * second tap takes the tick back. The rows leave with the last open homework.
 */
const holds = ({ seen, homework = [] }: State) =>
  seen.visible && seen.reader && homework.some(({ doneOn }) => doneOn === undefined);

/** The line of `key` has finished arriving or leaving. */
export const settled = (state: State, key: string): State => {
  const line = state.shown.find((each) => each.key === key);

  if (line === undefined) return state;

  if (line.motion !== "leaves") {
    return lay(
      {
        ...state,
        shown: state.shown.map((each) => (each === line ? { ...each, motion: "none" } : each)),
      },
      false,
    );
  }

  return lay({ ...state, shown: state.shown.filter((each) => each !== line) }, false, key);
};

/** The student taps the box of `id` on this list. */
export const tapped = (state: State, id: string): State => ({
  ...state,
  mine: new Set([...state.mine, id]),
});

/**
 * Lays the lines out again. A row whose homework changed sides since it was shown leaves from its old
 * place, and its new one waits until it has left. `left` is the line that just did.
 */
const lay = (state: State, first: boolean, left?: string): State => {
  const { homework, today, scope, shown, seen } = state;

  if (homework === undefined || today === undefined) return state;
  const now = new Map(homework.map((each) => [each.id, each]));
  const motion = holds(state) ? "none" : "leaves";

  const leaving = shown.flatMap((each): ReadonlyArray<Shown & { readonly key: string }> => {
    if (each.line._tag !== "Row") return [];

    const source = now.get(each.line.source.id);

    // The line keeps its key, so the row on screen draws the tick instead of being made anew.
    return source === undefined || keyOf(Line.Row({ ...each.line, source })) === each.key
      ? []
      : [{ key: each.key, line: Line.Row({ ...each.line, source }), motion }];
  });

  const held = new Set(leaving.map(({ line }) => (line._tag === "Row" ? line.source.id : "")));

  const groups = HomeworkItem.groups(
    homework.filter((each) => !held.has(each.id) && (scope === "all" || each.doneOn === undefined)),
    today,
  );

  const anyOpen =
    homework.some((each) => each.doneOn === undefined) ||
    leaving.some(({ key }) => key.startsWith("open"));

  const lines: ReadonlyArray<Line> = [
    ...(anyOpen ? [] : [empty(state, now, left)]),
    ...groups.flatMap(({ group, homework: sources }) => [
      ...(scope === "all" ? [Line.Heading({ group })] : []),
      ...sources.map((source) => Line.Row({ group, source })),
    ]),
  ];

  const before = new Map(shown.map((each) => [each.key, each]));

  const laid = lines.map((line) => {
    const key = keyOf(line);
    const known = before.get(key);

    return {
      key,
      line,
      motion:
        known === undefined
          ? // The sun celebrates only in front of the student.
            first || (line._tag === "AllDone" && !seen.visible)
            ? ("none" as const)
            : ("arrives" as const)
          : known.motion === "leaves"
            ? ("none" as const)
            : known.motion,
    };
  });

  return { ...state, shown: weave(shown, laid, leaving) };
};

/** What stands where nothing is open. Once the list saw the last one done, it stays said. */
const empty = (
  { shown, mine, ever }: State,
  now: ReadonlyMap<string, HomeworkItem.Source>,
  left: string | undefined,
): Line => {
  const said = shown.find(({ line }) => line._tag === "AllDone");

  if (said !== undefined) return said.line;

  const id = left?.startsWith("open ") === true ? left.slice("open ".length) : undefined;

  return id !== undefined && now.get(id)?.doneOn !== undefined
    ? Line.AllDone({ mine: mine.has(id) })
    : Line.NothingOpen({ ever });
};

/**
 * Puts what leaves back where it was: below the line it followed. Its heading stays while it does,
 * even if it was the group's last.
 */
const weave = (
  shown: State["shown"],
  laid: State["shown"],
  leaving: State["shown"],
): State["shown"] => {
  const [row] = leaving;

  if (row === undefined) return laid;

  const stays = new Map([...laid, ...leaving].map((each) => [each.key, each]));

  const groups = new Set(leaving.flatMap(({ line }) => (line._tag === "Row" ? [line.group] : [])));

  const woven = [...laid];

  shown.forEach((each, index) => {
    const line =
      each.line._tag === "Heading" && groups.has(each.line.group)
        ? (stays.get(each.key) ?? { ...each, motion: row.motion })
        : leaving.find(({ key }) => key === each.key);

    if (line === undefined || woven.some(({ key }) => key === line.key)) return;

    const above = shown
      .slice(0, index)
      .findLast(({ key }) => woven.some((placed) => placed.key === key));

    woven.splice(woven.findIndex(({ key }) => key === above?.key) + 1, 0, line);
  });

  return woven;
};
