import type { ComponentRef, RefObject } from "react";
import { StyleSheet, View } from "react-native";

import { Heading } from "./Heading.tsx";
import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useLargeFont } from "./useLargeText.ts";

export interface SheetHeadingProps {
  readonly heading: string;
  /** A line below it, such as the Halbjahr a grade goes into. */
  readonly about?: string | undefined;
  /** The word beside the heading that drops what was entered, once there is something to drop. */
  readonly leave?: { readonly label: string; readonly onPress: () => void } | undefined;
}

/** What a sheet with a form is called, and the way out that drops the draft. */
export function SheetHeading({
  heading,
  about,
  leave,
  title,
}: SheetHeadingProps & {
  /** The sheet's `useFocusOnMount`: a heading that moves within its sheet takes the focus only once. */
  readonly title: RefObject<ComponentRef<typeof View> | null>;
}) {
  const { color } = Theme.useTheme();
  // At large text the word would leave the heading a column one letter wide.
  const large = useLargeFont();

  return (
    <View style={large ? styles.stacked : styles.row}>
      {/* It takes the first focus, which would otherwise be on the word that drops a kept draft. */}
      <View ref={title} tabIndex={-1} style={[styles.heading, large ? styles.wide : styles.rest]}>
        <Heading variant="dates" accessibilityRole="header">
          {heading}
        </Heading>
        {about === undefined ? null : (
          <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
            {about}
          </Text>
        )}
      </View>
      {leave === undefined ? null : (
        <Press
          accessibilityRole="button"
          onPress={leave.onPress}
          style={[styles.leave, large ? styles.below : styles.beside]}
        >
          <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
            {leave.label}
          </Text>
        </Press>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall with the word beside it as without, so nothing moves with the first pick or letter.
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.md,
    minHeight: Tokens.layout.minTarget,
  },
  // Its ring stays clear of what scrolls below it.
  stacked: { alignItems: "flex-start", paddingBottom: Tokens.space.sm },
  // As wide as its line, so the heading knows its room.
  // The browser rings what it holds too, and the words' own box is taller than their line. With room for
  // it the ring is one shape.
  heading: {
    borderRadius: Tokens.radius.cell,
    paddingVertical: Tokens.space.xs,
    marginVertical: -Tokens.space.xs,
  },
  rest: { flex: 1 },
  wide: { alignSelf: "stretch" },
  leave: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  // Its text stands on the margin, its target reaches past it.
  beside: { marginRight: -Tokens.space.md },
  below: { marginLeft: -Tokens.space.md },
});
