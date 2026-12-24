import { Fold } from "@stu/ui/Fold";
import { memoByValue } from "@stu/ui/memo-by-value";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import type { CivilTime } from "@stu/core";
import { StyleSheet, View } from "react-native";

import { AllDone } from "./AllDone.tsx";
import type { HomeworkItem } from "./HomeworkItem.ts";
import { Lines } from "./Lines.ts";
import { NothingOpen } from "./NothingOpen.tsx";
import { TickRow } from "./TickRow.tsx";
import { type From, stays } from "./useHomeworkList.tsx";

export interface HomeworkLineProps extends Lines.Shown {
  /** `Lines.keyOf` the line as it was first shown. */
  readonly lineKey: string;
  readonly today: CivilTime.PlainDate;
  /** Whether the list shows its groups' headings. */
  readonly headed: boolean;
  readonly onTick: (item: HomeworkItem.Item, from: From) => void;
  readonly onPass: (past: boolean) => void;
  readonly onAllDone: (from: From) => void;
  /** Opens a homework's page, if there is one. */
  readonly onOpen?: ((id: string) => void) | undefined;
}

/** One line of `useHomeworkList`, which opens and closes with it. */
export const HomeworkLine = memoByValue(function HomeworkLine({
  line,
  motion,
  lineKey,
  today,
  headed,
  onTick,
  onPass,
  onAllDone,
  onOpen,
}: HomeworkLineProps) {
  return (
    <Fold
      open={motion !== "leaves"}
      arrives={motion === "arrives"}
      closesAfter={stays(lineKey, motion)}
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
            today={today}
            onTick={onTick}
            onPass={onPass}
            onOpen={onOpen}
          />
        ),
        AllDone: ({ mine }) => (
          <AllDone onArrive={mine && motion === "arrives" ? onAllDone : undefined} />
        ),
        NothingOpen: ({ ever }) => <NothingOpen ever={ever} />,
      })}
    </Fold>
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
