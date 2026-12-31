import { Arrive } from "@stu/ui/Arrive";
import { Paper } from "@stu/ui/Paper";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Tokens } from "@stu/ui/Tokens";

/** The student's notebook: its blue cover with a paper label. It opens to the left once `opened`. */
export function NotebookCover({
  opened = false,
  delay = 0,
  low = false,
  height,
  over,
  children,
}: {
  readonly opened?: boolean;
  /** Milliseconds before it opens, as after its lock came off. */
  readonly delay?: number;
  /** Less of the cover shows round the label, on a short screen. */
  readonly low?: boolean;
  /** Its whole height, where the notebook is the picture of a screen. */
  readonly height?: number;
  /** What lies over cover and label, such as a band with a lock. */
  readonly over?: ReactNode;
  /** On the label. */
  readonly children: ReactNode;
}) {
  // One tree, open or not, so that the label's fields keep what they hold and the focus stays.
  return (
    <Arrive from={opened ? "opened" : "here"} duration={opens} delay={opened ? delay : 0}>
      <View
        style={[
          styles.cover,
          low ? styles.low : null,
          height === undefined ? null : { height, minHeight: 0 },
        ]}
      >
        <View style={styles.spine} />
        <Paper style={styles.label}>{children}</Paper>
        {over}
      </View>
    </Arrive>
  );
}

/** How long the cover takes to open, in ms. */
export const opens = 420;

const styles = StyleSheet.create({
  cover: {
    minHeight: 220,
    paddingLeft: Tokens.space.xxxl,
    paddingRight: Tokens.space.lg,
    paddingTop: Tokens.space.xl,
    // The cover shows below its label.
    paddingBottom: Tokens.space.xxxl + Tokens.space.xl,
    borderTopLeftRadius: 12,
    borderBottomLeftRadius: 12,
    borderTopRightRadius: 26,
    borderBottomRightRadius: 26,
    backgroundColor: "#3674C7",
  },
  low: { minHeight: 0, paddingTop: Tokens.space.md, paddingBottom: Tokens.space.xxxl },
  spine: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 26,
    // Its own corners, as a cover that cut off what leaves it would also cut off a falling lock.
    borderTopLeftRadius: 12,
    borderBottomLeftRadius: 12,
    backgroundColor: "#285A9E",
  },
  label: { gap: Tokens.space.md },
});
