import { Press } from "@stu/ui/Press";
import { Shine } from "@stu/ui/Shine";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Vector } from "@stu/ui/Vector";
import type { ComponentRef, Ref } from "react";
import { Image, StyleSheet, View } from "react-native";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";

export interface PhotoPrintProps {
  readonly photo: HomeworkPhoto.Photo;
  /** "Foto 1 von 2" */
  readonly label: string;
  /** Degrees it lies turned by. */
  readonly turn: number;
  /** The colour of the paper clip that holds it, where one does. */
  readonly clip?: string | undefined;
  /** It is in the student's hand, so its place is empty. */
  readonly lifted?: boolean;
  readonly onLift?: (() => void) | undefined;
  /** Takes away a photo the server has no more. */
  readonly onRemove?: (() => void) | undefined;
  /** The print itself, which a lifted photo leaves from. */
  readonly ref?: Ref<ComponentRef<typeof View>> | undefined;
}

/**
 * A photo as a print on paper: a white edge, a slight turn and a shadow. One that isn't here yet is an
 * empty print, which says why.
 */
export function PhotoPrint({
  photo,
  label,
  turn,
  clip,
  lifted = false,
  onLift,
  onRemove,
  ref,
}: PhotoPrintProps) {
  const lies = { transform: [{ rotate: `${String(turn)}deg` }], opacity: lifted ? 0 : 1 };
  const held = clip === undefined ? null : <Clip color={clip} />;

  return HomeworkPhoto.Picture.$match(photo.picture, {
    Here: ({ uri }) => (
      <Press
        gives="cell"
        accessibilityRole="button"
        accessibilityLabel={`${label}, groß ansehen`}
        onPress={onLift}
        style={styles.press}
      >
        <View ref={ref} collapsable={false} style={[styles.print, lies]}>
          <Image source={{ uri }} resizeMode="cover" style={styles.picture} />
        </View>
        {held}
      </Press>
    ),
    Loading: ({ offline }) => (
      <Empty lies={lies} label={label} text={offline ? "offline" : "loading"} />
    ),
    Missing: () => <Empty lies={lies} label={label} text="missing" onRemove={onRemove} />,
  });
}

function Empty({
  lies,
  label,
  text,
  onRemove,
}: {
  readonly lies: object;
  readonly label: string;
  readonly text: "loading" | "offline" | "missing";
  readonly onRemove?: (() => void) | undefined;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.print, styles.empty, { backgroundColor: color.paperRule }, lies]}>
      {text === "loading" ? <Shine /> : null}
      <View style={styles.tall} />
      <View style={styles.says}>
        <Text
          variant="callout"
          weight="heavy"
          accessibilityLabel={`${label}: ${HomeworkPhoto.sentences[text]}`}
          style={[styles.words, { color: color.paperSoft }]}
        >
          {HomeworkPhoto.sentences[text]}
        </Text>
        {onRemove === undefined ? null : (
          <Press
            accessibilityRole="button"
            accessibilityLabel={`${label} entfernen`}
            onPress={onRemove}
            style={styles.remove}
          >
            <Text variant="callout" weight="heavy" style={styles.removeWord}>
              Entfernen
            </Text>
          </Press>
        )}
      </View>
    </View>
  );
}

const wire = "M19 16V43a7 7 0 0 1-14 0V12a5 5 0 0 1 10 0V40a2.5 2.5 0 0 1-5 0V17";

/** A paper clip in the subject's colour, over the print's upper edge. */
function Clip({ color }: { readonly color: string }) {
  return (
    <View aria-hidden style={styles.clip}>
      <Vector
        width={26}
        height={58}
        viewBox="0 0 26 58"
        paths={[
          // `Vector` tells its paths apart by what they draw.
          { d: `${wire}v0`, stroke: "rgba(255, 255, 255, 0.85)", strokeWidth: 5.5 },
          { d: wire, stroke: color, strokeWidth: 3 },
        ]}
      />
    </View>
  );
}

const edge = 6;

const styles = StyleSheet.create({
  press: { cursor: "pointer", borderRadius: 3 },
  print: {
    width: "100%",
    aspectRatio: 3 / 4,
    borderWidth: edge,
    borderColor: "#FFFFFF",
    borderRadius: 3,
    backgroundColor: "#FFFFFF",
    boxShadow: "0 1px 2px rgba(32, 55, 85, 0.35), 0 9px 16px -6px rgba(32, 55, 85, 0.5)",
  },
  picture: { width: "100%", height: "100%", borderRadius: 1 },
  // As high as a photo, or as its words need.
  empty: { aspectRatio: undefined, flexDirection: "row", overflow: "hidden" },
  tall: { width: 0, paddingBottom: "133.33%" },
  says: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.xs,
    padding: Tokens.space.xs,
  },
  words: { textAlign: "center" },
  remove: {
    justifyContent: "center",
    minHeight: Tokens.layout.minTarget,
    paddingHorizontal: Tokens.space.sm,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  removeWord: { color: "#A6232D", textDecorationLine: "underline" },
  clip: {
    position: "absolute",
    left: 18,
    top: -24,
    transform: [{ rotate: "-7deg" }],
    pointerEvents: "none",
  },
});
