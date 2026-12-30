import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Fade } from "@stu/ui/Fade";
import { Heading } from "@stu/ui/Heading";
import { actionAt } from "@stu/ui/PageBar";
import { Pen } from "@stu/ui/Pen";
import { Springs } from "@stu/ui/Springs";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { Vector } from "@stu/ui/Vector";
import { StyleSheet, View } from "react-native";

import { StatusArt } from "../status/StatusArt.ts";
import { DayArt } from "../timetable/DayArt.ts";
import { never } from "./NothingOpen.tsx";
import { useWayToPlus, type Ways } from "./useWayToPlus.ts";

export interface FirstHomeworkProps {
  /** Whether the way to the plus is clear: it is there, and no card stands between. */
  readonly points: boolean;
  /** The first row fades in, and it fades out in its old place, both for `Springs.takes("rowClose")`. */
  readonly leaves: boolean;
}

/**
 * Homework's page before the first entry: the backpack, whose pencil draws a line to the plus. It fills
 * the column below the `PageBar` that has the plus, so the line scrolls with both.
 */
export function FirstHomework({ points, leaves }: FirstHomeworkProps) {
  const { page, art, ways, onLayout } = useWayToPlus();
  // The title reaches the right edge then, and the line would cross it.
  const large = useLargeFont();

  return (
    <Fade
      gone={leaves}
      duration={Springs.takes("rowClose")}
      onLayout={onLayout}
      style={
        leaves && ways !== undefined
          ? [styles.leaving, { top: ways.page.y, width: ways.page.width, height: ways.page.height }]
          : styles.stands
      }
    >
      <View ref={page} collapsable={false} style={styles.page}>
        {points && !large && ways !== undefined ? <Way {...ways} /> : null}
        <View ref={art} aria-hidden collapsable={false} style={styles.art}>
          <Backpack />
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
    </Fade>
  );
}

/**
 * The backpack alone, on the second page where a homework's sheet will lie. The words then stand in the
 * list, and the plus on its page, so no line leads there.
 */
export function FirstBeside({ leaves }: Pick<FirstHomeworkProps, "leaves">) {
  return (
    <Fade gone={leaves} duration={Springs.takes("rowClose")} style={styles.beside}>
      <View aria-hidden style={styles.art}>
        <Backpack />
      </View>
    </Fade>
  );
}

function Backpack() {
  return (
    <Arrive from="small" duration={520}>
      <Drawing xml={DayArt.bag} size={bag} />
      <View style={styles.pencil}>
        <Arrive from="hop" delay={draws.delay} duration={draws.duration}>
          <Drawing xml={StatusArt.pencil} size={50} />
        </Arrive>
      </View>
    </Arrive>
  );
}

/** The line from the pencil's end up to the plus, drawn as the page opens. */
function Way({ page, x: bagX, y: bagY }: Ways) {
  const { color } = Theme.useTheme();
  const from = { x: bagX + 134, y: bagY + 40 };
  const to = { x: page.width - actionAt.right, y: actionAt.bottom - page.y + Tokens.space.sm };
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

  const points = [
    { x: edge, y: height - edge },
    { x: edge + (x - edge) * 0.7, y: height - edge - rise * 0.18 },
    { x: x + 8, y: y + rise * 0.5 },
    { x, y },
  ];

  // Around by its two bends, which is a little further than the curve.
  const length = points
    .slice(1)
    .reduce(
      (sum, to, index) =>
        sum + Math.hypot(to.x - (points[index]?.x ?? to.x), to.y - (points[index]?.y ?? to.y)),
      0,
    );

  return (
    <>
      <Pen
        width={width}
        height={height}
        d={points
          .map((point, index) => `${index === 0 ? "M" : index === 1 ? "C" : ""}${at(point)}`)
          .join(" ")}
        length={length}
        color={line.stroke}
        strokeWidth={line.strokeWidth}
        {...draws}
        style={place}
      />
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

const at = (point: { readonly x: number; readonly y: number }) =>
  `${String(point.x)} ${String(point.y)}`;

const bag = 150;

/** Once the backpack stands. */
const draws = { delay: 500, duration: 900 };

/** Room for the line's round ends. */
const edge = 4;

const styles = StyleSheet.create({
  stands: { flexGrow: 1 },
  leaving: { position: "absolute", left: 0 },
  page: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.xl,
    paddingVertical: Tokens.space.xl,
    paddingHorizontal: Tokens.layout.margin,
  },
  // Over the first sheet as it comes.
  beside: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  way: { position: "absolute" },
  art: { width: bag, height: bag },
  // In the backpack's hand.
  pencil: { position: "absolute", left: 108, top: 22 },
  words: { alignItems: "center", alignSelf: "stretch", gap: Tokens.space.xxs },
  white: { color: "#FFFFFF", textAlign: "center" },
});
