import { Frame } from "@stu/ui/Frame";
import { Arrive } from "@stu/ui/Arrive";
import { Checkable } from "@stu/ui/Checkable";
import { StandOut } from "@stu/ui/StandOut";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import type { SubjectMark } from "./SubjectMark.ts";
import { SubjectMarker } from "./SubjectMarker.tsx";
import { SubjectSticker } from "./SubjectSticker.tsx";
import { useRail } from "./useRail.ts";

/** A course to pick by its subject. */
export interface CourseChoice {
  readonly id: string;
  readonly subject: string;
  /** The subject as a week's cell names it, such as "Mathe". */
  readonly short: string;
  readonly mark: SubjectMark.Mark;
}

export interface SubjectRailProps {
  readonly choices: ReadonlyArray<CourseChoice>;
  readonly chosen: string | null;
  readonly onChoose: (id: string) => void;
}

/**
 * The student's subjects as stickers to pick one from, the chosen one large and tilted. A phone
 * scrolls them sideways, with half of the next one in view; a dialog and an open fold show them all.
 */
export function SubjectRail({ choices, chosen, onChoose }: SubjectRailProps) {
  const { fontScale } = useWindowDimensions();
  const { width, height } = Frame.useFrame();
  // A phone held sideways is as wide, but two rows would leave no room for the words.
  const wide = width >= Tokens.layout.dialogWidth && height >= Tokens.layout.leastHeight;
  const cell = wide ? widest : cellWidth(width, fontScale);

  const rail = useRail(
    choices.findIndex(({ id }) => id === chosen),
    { cell, room: width, start: edge },
  );

  const stickers = choices.map((choice, index) => {
    const out = choice.id === chosen;

    return (
      <Arrive
        key={choice.id}
        from="small"
        duration={420}
        // The ones in view land one after the other.
        delay={index < 6 ? 70 + index * 35 : 0}
      >
        <Checkable
          kind="radio"
          checked={out}
          label={choice.subject}
          onPress={() => onChoose(choice.id)}
          style={() => [styles.cell, { width: cell }]}
        >
          <View style={styles.art}>
            <StandOut out={out}>
              {choice.mark.art === undefined ? (
                <SubjectMarker mark={choice.mark} size={art} />
              ) : (
                <SubjectSticker art={choice.mark.art} size={art} />
              )}
            </StandOut>
          </View>
          <Name out={out}>{choice.short}</Name>
        </Checkable>
      </Arrive>
    );
  });

  return wide ? (
    <View accessibilityRole="radiogroup" aria-label="Fach" style={[styles.bleed, styles.wrapped]}>
      {stickers}
    </View>
  ) : (
    <ScrollView
      ref={rail.ref}
      onContentSizeChange={rail.onContentSizeChange}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.bleed}
      contentContainerStyle={styles.row}
    >
      <View accessibilityRole="radiogroup" aria-label="Fach" style={styles.group}>
        {stickers}
      </View>
    </ScrollView>
  );
}

function Name({ out, children }: { readonly out: boolean; readonly children: string }) {
  const { color } = Theme.useTheme();

  return (
    <Text
      variant="footnote"
      weight={out ? "black" : "bold"}
      style={[styles.name, { color: out ? color.ink : color.inkSoft }]}
    >
      {children}
    </Text>
  );
}

/** What a sticker is drawn at. It rests at two thirds of that (`StandOut`). */
const art = 58;

const widest = 72;

/** The first sticker's room starts here, so its drawn edge stands near the margin. */
const edge = Tokens.space.md;

/** As wide as shows a whole number of stickers and half of the next, so the row looks unfinished. */
const cellWidth = (width: number, fontScale: number) => {
  const room = width - edge;
  const least = 66 * Math.min(Math.max(fontScale, 1), 2);

  return room / (Math.max(1, Math.floor(room / least - 0.5)) + 0.5);
};

const styles = StyleSheet.create({
  // Past the sheet's margin on both sides, so the stickers leave at the screen's edge.
  bleed: { marginHorizontal: -Tokens.layout.margin, flexGrow: 0 },
  // Room for the focus ring, which the scroll view would cut.
  row: { paddingHorizontal: edge, paddingVertical: Tokens.space.xs },
  group: { flexDirection: "row" },
  wrapped: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: edge },
  cell: { alignItems: "center", paddingBottom: Tokens.space.xs, borderRadius: Tokens.radius.cell },
  art: { height: 64, alignItems: "center", justifyContent: "center" },
  name: { textAlign: "center" },
});
