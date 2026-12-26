import { Icon } from "@stu/ui/Icon";
import type { Lifted, LightboxProps } from "@stu/ui/lifting";
import { Lightbox } from "@stu/ui/Lightbox";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { ScrollView, StyleSheet, View } from "react-native";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";
import type { Feel } from "./useHomeworkList.tsx";
import { usePhotoViewer } from "./usePhotoViewer.ts";

export interface PhotoViewerProps extends Pick<LightboxProps, "from" | "insets"> {
  readonly pictures: ReadonlyArray<Lifted>;
  /** The one in the student's hand. */
  readonly shown: string;
  readonly onShow: (id: string) => void;
  /** It lies on the page again, or is gone. */
  readonly onClose: () => void;
  /** Takes it off the homework, after the question here. Absent where it can't be. */
  readonly onRemove?: ((id: string) => void) | undefined;
  readonly onFeel: Feel;
}

/**
 * A photo picked up from its homework, on the whole screen, dark in both schemes. Every way the fingers
 * have, a button has too.
 */
export function PhotoViewer({ from, insets, onRemove, onFeel, ...viewer }: PhotoViewerProps) {
  const { box, asking, count, ask, keep, remove } = usePhotoViewer({ ...viewer, onRemove, onFeel });
  const { index, large, leaving } = box;

  return (
    <Lightbox {...box} label="Foto" from={from} insets={insets}>
      <View style={[styles.top, { paddingTop: insets.top + Tokens.space.sm }]}>
        <Press
          accessibilityRole="button"
          accessibilityLabel="Schließen"
          onPress={box.onPutDown}
          style={[styles.round, large ? styles.ground : null]}
        >
          <Icon name="cross" color={white} size={26} />
        </Press>
        {count > 1 && !large ? (
          <Text
            variant="headline"
            weight="heavy"
            accessibilityLiveRegion="polite"
            style={styles.white}
          >
            {`${String(index + 1)} von ${String(count)}`}
          </Text>
        ) : null}
        {/* As wide as the button, so the count stands in the middle. */}
        <View style={styles.round} />
      </View>
      {asking && leaving === undefined ? (
        <View accessibilityViewIsModal style={styles.question}>
          {}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.words,
              { paddingBottom: insets.bottom + Tokens.space.xl },
            ]}
          >
            <Text variant="title2" weight="black" accessibilityRole="header" style={styles.white}>
              {HomeworkPhoto.removal.title}
            </Text>
            <Text variant="callout" weight="bold" style={styles.soft}>
              {HomeworkPhoto.removal.text}
            </Text>
            <View style={styles.answers}>
              <Bar label="Behalten" wide onPress={keep} />
              <Bar label={HomeworkPhoto.removal.proceed} wide danger onPress={remove} />
            </View>
          </ScrollView>
        </View>
      ) : (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + Tokens.space.xl }]}>
          <Bar
            label={large ? "Kleiner" : "Größer"}
            name={large ? "Verkleinern" : "Vergrößern"}
            ground={large}
            onPress={() => box.onLarge(!large)}
          />
          {onRemove === undefined || large ? null : (
            <Press accessibilityRole="button" onPress={ask} style={styles.remove}>
              <Text variant="headline" weight="heavy" style={styles.removeWord}>
                Foto entfernen
              </Text>
            </Press>
          )}
        </View>
      )}
    </Lightbox>
  );
}

function Bar({
  label,
  name,
  wide = false,
  danger = false,
  ground = false,
  onPress,
}: {
  readonly label: string;
  /** For a screen reader, where one word says too little. */
  readonly name?: string;
  readonly wide?: boolean;
  readonly danger?: boolean;
  /** Over an enlarged photo, which may be white. */
  readonly ground?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={name === undefined ? label : `${label}, ${name}`}
      onPress={onPress}
      style={[
        styles.bar,
        wide ? styles.wide : null,
        danger ? styles.danger : null,
        ground ? styles.ground : null,
      ]}
    >
      <Text variant="headline" weight="heavy" style={styles.white}>
        {label}
      </Text>
    </Press>
  );
}

const white = "#FFFFFF";

const styles = StyleSheet.create({
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Tokens.space.md,
    pointerEvents: "box-none",
  },
  round: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.layout.minTarget / 2,
    cursor: "pointer",
  },
  bottom: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.md,
    paddingTop: Tokens.space.lg,
    paddingHorizontal: Tokens.layout.margin,
    pointerEvents: "box-none",
  },
  bar: {
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Tokens.layout.margin,
    borderRadius: Tokens.radius.pill,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    cursor: "pointer",
  },
  // Side by side, or below each other where the words need the room.
  wide: { flexGrow: 1, flexShrink: 0, paddingVertical: Tokens.space.xs },
  danger: { backgroundColor: "#C4303A" },
  ground: { backgroundColor: "rgba(11, 20, 32, 0.86)" },
  remove: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.sm,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  removeWord: { color: "#FFB3AD" },
  question: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: "100%",
    borderTopLeftRadius: Tokens.radius.card,
    borderTopRightRadius: Tokens.radius.card,
    backgroundColor: "#18221F",
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  words: {
    gap: Tokens.space.xs,
    paddingTop: Tokens.space.xl,
    paddingHorizontal: Tokens.layout.margin,
  },
  answers: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Tokens.space.md,
    marginTop: Tokens.space.md,
  },
  white: { color: white },
  soft: { color: "#C3CCD8" },
});
