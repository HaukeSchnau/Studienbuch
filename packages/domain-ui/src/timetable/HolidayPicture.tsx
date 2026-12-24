import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Vector } from "@stu/ui/Vector";
import { StyleSheet, View } from "react-native";

import { HolidayArt } from "./HolidayArt.ts";
import type { WeekItem } from "./WeekItem.ts";

const box = { width: 340, height: 600 };

const hills = {
  back: `M0 420C90 360 160 430 240 390S320 360 340 372V${String(box.height)}H0Z`,
  front: `M0 470C80 500 170 440 340 486V${String(box.height)}H0Z`,
};

/** A fir with its foot at `x`, `y`, 38 units tall at `size` 1. */
const fir = (x: number, y: number, size: number) => {
  const at = (dx: number, dy: number) => `${String(x + dx * size)} ${String(y + dy * size)}`;

  return `M${at(0, -34)}L${at(11, -12)}L${at(-11, -12)}ZM${at(0, -24)}L${at(15, 4)}L${at(-15, 4)}Z`;
};

const firs = [fir(40, 430, 1.5), fir(74, 424, 1), fir(286, 420, 1.7), fir(322, 424, 1.1)].join("");

/** Snowflakes over the sky, always in the same places. */
const flakes = Array.from({ length: 26 }, (_, index) => {
  const r = 1.6 + (index % 3);
  const d = String(2 * r);

  return `M${String(((index * 83) % box.width) - r)} ${String((index * 137) % 400)}a${String(r)} ${String(r)} 0 1 0 ${d} 0a${String(r)} ${String(r)} 0 1 0 -${d} 0`;
}).join("");

/** The lines' heights by their font sizes, and the last day's size by the name's. */
const line = { name: 1.22, until: 1.4 };
const share = 0.68;

type Closure = Extract<WeekItem.Span, { readonly kind: "closure" }>;

/**
 * Days without school as one picture across their columns, with the closure's name and its last day.
 * A single column is too narrow for the words, so there they run upwards along it.
 */
export function HolidayPicture({
  closure,
  width,
  height,
  scale,
}: {
  readonly closure: Closure;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}) {
  const { color } = Theme.useTheme();
  const upright = closure.from === closure.to;
  const art = Math.min(116, width);
  const length = height - art - 4 * Tokens.space.lg;
  const room = upright ? length : width - 2 * Tokens.space.sm;

  // Turned, the two lines stand side by side in the column, so its width limits them too.
  const size = upright
    ? Math.min(22 * scale, (width - 8) / (line.name + share * line.until))
    : 22 * scale;

  // "Weihnachtsferien" may break before its "ferien".
  const name = TextWidth.wrap(closure.name.replace(/(?<=\p{L})ferien$/u, "\u00ADferien"), "900", {
    size,
    room,
    most: upright ? 1 : 3,
  });

  const until = TextWidth.fit({ texts: [closure.until] }, "700", { size: size * share, room });

  const scene = HolidayArt.isWinter(closure.art)
    ? [
        { d: hills.back, fill: color.snowFar },
        { d: firs, fill: color.fir },
        { d: hills.front, fill: color.snow },
        { d: flakes, fill: color.snow },
      ]
    : [
        { d: hills.back, fill: color.meadowFar },
        { d: firs, fill: color.fir },
        { d: hills.front, fill: color.meadow },
      ];

  return (
    <View
      accessible
      accessibilityLabel={`${closure.name}, ${closure.until}`}
      style={[styles.picture, { width, height, backgroundColor: color.sky }]}
    >
      <Vector
        width="100%"
        height="100%"
        viewBox={`0 0 ${String(box.width)} ${String(box.height)}`}
        preserveAspectRatio="xMidYMax slice"
        paths={scene}
        style={styles.scene}
      />
      <View style={[styles.art, { left: (width - art) / 2 }]}>
        <Drawing xml={HolidayArt.drawings[closure.art]} size={art} />
      </View>
      <View style={[styles.words, upright ? [styles.upright, { height: length }] : null]}>
        <View style={upright ? [styles.turned, { width: length }] : null}>
          <Text
            variant="lesson"
            allowFontScaling={false}
            style={[styles.centred, { fontSize: name.size, lineHeight: name.size * line.name }]}
          >
            {name.lines.join("\n")}
          </Text>
          <Text
            variant="lessonRoom"
            allowFontScaling={false}
            style={[
              styles.centred,
              styles.until,
              { fontSize: until.size, lineHeight: until.size * line.until },
            ]}
          >
            {until.text}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { borderRadius: Tokens.radius.tile, overflow: "hidden" },
  scene: { position: "absolute", top: 0, left: 0 },
  art: { position: "absolute", bottom: 58 },
  words: {
    position: "absolute",
    top: Tokens.space.xxl,
    left: Tokens.space.sm,
    right: Tokens.space.sm,
  },
  upright: {
    top: Tokens.space.lg,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  // Laid out as wide as the column is tall, then turned: a turn moves nothing in the layout.
  turned: { transform: [{ rotate: "-90deg" }] },
  centred: { textAlign: "center" },
  until: { marginTop: Tokens.space.xxs },
});
