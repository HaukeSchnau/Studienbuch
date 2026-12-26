import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Heading } from "@stu/ui/Heading";
import { actionAt } from "@stu/ui/PageBar";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { Vector } from "@stu/ui/Vector";
import { Wipe } from "@stu/ui/Wipe";
import { StyleSheet, View } from "react-native";

import { StatusArt } from "../status/StatusArt.ts";
import { DayArt } from "../timetable/DayArt.ts";
import { never } from "./NothingOpen.tsx";
import { useWayToPlus, type Ways } from "./useWayToPlus.ts";

export interface FirstHomeworkProps {
  /** Whether the way to the plus is clear: it is there, and no card stands between. */
  readonly points: boolean;
}

/**
 * Homework's page before the first entry: the backpack, whose pencil draws a line to the plus. It fills
 * the column below the `PageBar` that has the plus, so the line scrolls with both.
 */
export function FirstHomework({ points }: FirstHomeworkProps) {
  const { page, art, ways, onLayout } = useWayToPlus();
  // The title reaches the right edge then, and the line would cross it.
  const large = useLargeFont();

  return (
    <View ref={page} collapsable={false} onLayout={onLayout} style={styles.page}>
      {points && !large && ways !== undefined ? <Way {...ways} /> : null}
      <View ref={art} aria-hidden collapsable={false} style={styles.art}>
        <Arrive from="small" duration={520}>
          <Drawing xml={DayArt.bag} size={bag} />
          <View style={styles.pencil}>
            <Arrive from="hop" delay={draws.delay} duration={draws.duration}>
              <Drawing xml={StatusArt.pencil} size={50} />
            </Arrive>
          </View>
        </Arrive>
      </View>
      <View accessibilityLiveRegion="polite" style={styles.words}>
        <Heading variant="title2" weight="black" style={styles.white}>
          {never.title}
        </Heading>
        <Text variant="callout" weight="bold" style={styles.white}>
          {never.text}
        </Text>
      </View>
    </View>
  );
}

/** The line from the pencil's end up to the plus, drawn as the page opens. */
function Way({ width: across, top, x: bagX, y: bagY }: Ways) {
  const { color } = Theme.useTheme();
  const from = { x: bagX + 134, y: bagY + 40 };
  const to = { x: across - actionAt.right, y: actionAt.bottom - top + Tokens.space.sm };
  const rise = from.y - to.y;

  // On a page this low the backpack stands right below the plus.
  if (rise < 90) return null;

  const left = from.x - edge;
  const width = to.x - left + 14 + edge;
  const height = rise + 2 * edge;
  const [x, y] = [to.x - left, edge];
  const box = `0 0 ${String(width)} ${String(height)}`;
  const line = { stroke: color.heroUnderline, strokeWidth: 4 };
  const place = [styles.way, { left, top: to.y - edge }];

  const curve = [
    `M${String(edge)} ${String(height - edge)}`,
    `C${String(edge + (x - edge) * 0.7)} ${String(height - edge - rise * 0.18)}`,
    `${String(x + 8)} ${String(y + rise * 0.5)}`,
    `${String(x)} ${String(y)}`,
  ].join(" ");

  return (
    <>
      <Wipe width={width} height={height} {...draws} style={place}>
        <Vector width={width} height={height} viewBox={box} paths={[{ d: curve, ...line }]} />
      </Wipe>
      <View aria-hidden pointerEvents="none" style={place}>
        <Arrive from="here" delay={draws.delay + draws.duration - 50} duration={150}>
          <Vector
            width={width}
            height={height}
            viewBox={box}
            paths={[
              {
                d: `M${String(x - 12)} ${String(y + 18)}L${String(x)} ${String(y)} ${String(x + 14)} ${String(y + 16)}`,
                ...line,
              },
            ]}
          />
        </Arrive>
      </View>
    </>
  );
}

const bag = 150;

/** Once the backpack stands. */
const draws = { delay: 500, duration: 900 };

/** Room for the line's round ends. */
const edge = 4;

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.xl,
    paddingVertical: Tokens.space.xl,
    paddingHorizontal: Tokens.layout.margin,
  },
  way: { position: "absolute" },
  art: { width: bag, height: bag },
  // In the backpack's hand.
  pencil: { position: "absolute", left: 108, top: 22 },
  words: { alignItems: "center", alignSelf: "stretch", gap: Tokens.space.xxs },
  white: { color: "#FFFFFF", textAlign: "center" },
});
