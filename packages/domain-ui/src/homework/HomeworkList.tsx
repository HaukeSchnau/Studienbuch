import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { TickedBox } from "@stu/ui/TickBox";
import { memoByValue } from "@stu/ui/memo-by-value";
import { Tokens } from "@stu/ui/Tokens";
import { useLingeringOrder } from "@stu/ui/useLingeringOrder";
import type { CivilTime } from "@stu/core";
import * as Data from "effect/Data";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HomeworkItem } from "./HomeworkItem.ts";
import { HomeworkRow } from "./HomeworkRow.tsx";

/**
 * One line of the full list ("Alle"). The screen hands the lines to a list that renders only those
 * near the screen, as a diligent student holds up to 2,000 homework by the end of a school year.
 */
export type Line = Data.TaggedEnum<{
  Heading: { readonly title: "Offen" | "Erledigt" };
  NothingOpen: {};
  Row: { readonly source: HomeworkItem.Source; readonly divided: boolean };
}>;

export const Line = Data.taggedEnum<Line>();

/**
 * Every homework of the notebook in two parts, "Offen" and "Erledigt", as white rows on the page's
 * sheet. A ticked row stays in its place for a moment, as on the panel, before it changes parts.
 * No lines while `homework` is `undefined`, as while the device still reads it. The sort runs again
 * only for a new `homework` array, not when a lingering row moves on.
 */
export function useHomeworkLines(
  homework: ReadonlyArray<HomeworkItem.Source> | undefined,
): ReadonlyArray<Line> {
  const listing = homework === undefined ? undefined : HomeworkItem.list(homework);

  const entries: ReadonlyArray<Entry> =
    listing === undefined ? [] : [...listing.open, split, ...listing.done];

  const shown = useLingeringOrder(entries, idOf, HomeworkItem.linger);

  if (listing === undefined) return [];

  const at = shown.indexOf(split);

  const open = shown.slice(0, at).filter(isSource);
  const done = shown.slice(at + 1).filter(isSource);

  return [
    offen,
    ...(open.length === 0 ? [nothingOpen] : rows(open)),
    ...(done.length === 0 ? [] : [erledigt, ...rows(done)]),
  ];
}

const offen = Line.Heading({ title: "Offen" });
const erledigt = Line.Heading({ title: "Erledigt" });
const nothingOpen = Line.NothingOpen();

const rows = (sources: ReadonlyArray<HomeworkItem.Source>): ReadonlyArray<Line> =>
  sources.map((source, index) => Line.Row({ source, divided: index > 0 }));

/** A line's key in the list. No homework id is a heading's word. */
export const lineKey: (line: Line) => string = Line.$match({
  Heading: ({ title }) => title,
  NothingOpen: ({ _tag }) => _tag,
  Row: ({ source }) => source.id,
});

export interface HomeworkLineProps {
  readonly line: Line;
  readonly today: CivilTime.PlainDate;
  readonly onToggle: (id: string, done: boolean) => void;
  readonly onOpen: (id: string) => void;
  /** Opens the sheet for a new homework, from the note that nothing is open. */
  readonly onAdd?: (() => void) | undefined;
}

/** One line. With stable handlers, a save renders only the rows that changed. */
export const HomeworkLine = memoByValue(function HomeworkLine({
  line,
  today,
  onToggle,
  onOpen,
  onAdd,
}: HomeworkLineProps) {
  const { color } = Theme.useTheme();

  return Line.$match(line, {
    Heading: ({ title }) => <Heading after={title === "Erledigt"}>{title}</Heading>,
    NothingOpen: () => (
      <Notice
        title="Keine Hausaufgaben offen"
        text="Genieß die freie Zeit!"
        picture={<TickedBox color={color.accent} size={44} />}
        onAdd={onAdd}
      />
    ),
    Row: ({ source, divided }) => (
      <HomeworkRow
        item={HomeworkItem.make(source, today)}
        onToggle={onToggle}
        onOpen={onOpen}
        divided={divided}
      />
    ),
  });
});

/** What the list shows while the device has no key to the notebook. */
export function HomeworkLocked() {
  return <Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />;
}

// Where the open part ends. Lingering on one sequence that holds it keeps a ticked row in its part
// until the order settles, because the sequence keeps its ids. No homework id is this word.
const split = "split";

type Entry = HomeworkItem.Source | typeof split;

const idOf = (entry: Entry) => (entry === split ? split : entry.id);

const isSource = (entry: Entry): entry is HomeworkItem.Source => entry !== split;

/** `after`: the heading follows the other part, with the gap the parts had between them. */
function Heading({ children, after }: { readonly children: string; readonly after: boolean }) {
  const { color } = Theme.useTheme();

  return (
    <Text
      variant="title2"
      accessibilityRole="header"
      aria-level={2}
      style={[styles.heading, after ? styles.after : null, { color: color.accent }]}
    >
      {children}
    </Text>
  );
}

function Notice({
  title,
  text,
  picture,
  onAdd,
}: {
  readonly title: string;
  readonly text: string;
  readonly picture?: ReactNode;
  readonly onAdd?: (() => void) | undefined;
}) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      {picture}
      <Text variant="headline" weight="bold" style={styles.center}>
        {title}
      </Text>
      <Text variant="subhead" style={[styles.center, { color: color.inkSoft }]}>
        {text}
      </Text>
      {onAdd === undefined ? null : (
        <View style={styles.noticeAction}>
          <Button small kind="action" icon="plus" label="Hausaufgabe eintragen" onPress={onAdd} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: Tokens.space.xs },
  after: { marginTop: Tokens.space.xl },
  notice: {
    alignItems: "center",
    gap: Tokens.space.xs,
    paddingVertical: Tokens.space.xl,
  },
  center: { textAlign: "center" },
  noticeAction: { marginTop: Tokens.space.md },
});
