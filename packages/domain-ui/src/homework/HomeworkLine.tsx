import { Fold } from "@stu/ui/Fold";
import { memoByValue } from "@stu/ui/memo-by-value";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusGoesOn } from "@stu/ui/useFocusGoesOn";
import type { CivilTime } from "@stu/core";
import type { ComponentRef } from "react";
import { StyleSheet, View } from "react-native";

import type { HomeworkItem } from "./HomeworkItem.ts";
import { Lines } from "./Lines.ts";
import { AllDone, NothingOpen } from "./NothingOpen.tsx";
import { TickRow } from "./TickRow.tsx";
import { type From, stays } from "./useHomeworkList.tsx";

export interface HomeworkLineProps extends Lines.Shown {
  /** `Lines.keyOf` the line as it was first shown. */
  readonly lineKey: string;
  readonly today: CivilTime.PlainDate;
  /** Whether the list shows its groups' headings. */
  readonly headed: boolean;
  /** Whether it is evening, which the last homework of the day brings. */
  readonly evening: boolean;
  readonly onTick: (item: HomeworkItem.Item, from: From) => void;
  readonly onPass: (past: boolean) => void;
  /** Opens a homework's page, if there is one. */
  readonly onOpen?: ((id: string) => void) | undefined;
  /** `TickRowProps.chosen` */
  readonly chosen?: boolean | undefined;
  /**
   * On a list a ticked homework leaves for good, what takes the keyboard focus after its last row,
   * such as the list's heading (`useFocusGoesOn`). A function, because the props are compared by
   * value, and a ref holds the whole page.
   */
  readonly focusAfter?: (() => ComponentRef<typeof View> | null) | undefined;
}

/** One line of `useHomeworkList`, which opens and closes with it. */
export const HomeworkLine = memoByValue(function HomeworkLine({
  line,
  motion,
  lineKey,
  today,
  headed,
  evening,
  onTick,
  onPass,
  onOpen,
  chosen,
  focusAfter,
}: HomeworkLineProps) {
  const leaves = motion === "leaves";
  const after = stays(lineKey, motion);
  const row = useFocusGoesOn({ leaves, after, last: focusAfter });

  return (
    <View ref={row}>
      <Fold
        open={!leaves}
        // The sun pops up by itself, at once: its place is empty by then.
        arrives={motion === "arrives" && line._tag !== "AllDone"}
        closesAfter={after}
      >
        {Lines.Line.$match(line, {
          Heading: ({ group }) => (
            <View style={styles.heading}>
              <Text
                variant="headline"
                weight="black"
                accessibilityRole="header"
                aria-level={2}
                style={styles.white}
              >
                {group}
              </Text>
            </View>
          ),
          Row: ({ source, group }) => (
            <TickRow
              source={source}
              group={group}
              headed={headed}
              lands={motion === "arrives"}
              today={today}
              onTick={onTick}
              onPass={onPass}
              onOpen={onOpen}
              chosen={chosen}
            />
          ),
          AllDone: () => <AllDone evening={evening} arrives={motion === "arrives"} />,
          NothingOpen: ({ ever }) => <NothingOpen ever={ever} />,
        })}
      </Fold>
    </View>
  );
});

const styles = StyleSheet.create({
  heading: {
    paddingTop: Tokens.space.xl - Tokens.space.xs,
    paddingBottom: Tokens.space.xxs,
    paddingHorizontal: Tokens.layout.margin,
  },
  white: { color: "#FFFFFF" },
});
