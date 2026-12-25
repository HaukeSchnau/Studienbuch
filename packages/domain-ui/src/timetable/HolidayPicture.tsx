import { Drawing } from "@stu/ui/Drawing";
import { Sticker } from "@stu/ui/Sticker";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Vector } from "@stu/ui/Vector";
import { StyleSheet, View } from "react-native";

import { HolidayArt } from "./HolidayArt.ts";
import type { WeekItem } from "./WeekItem.ts";

const box = { width: 340, height: 600 };

/** A path from its commands and coordinates, each `x` and `y` in turn. */
type Path = ReadonlyArray<readonly [command: string, ...coordinates: ReadonlyArray<number>]>;

const floor = box.height;

const hills: Readonly<Record<"back" | "front", Path>> = {
  back: [
    ["M", 0, 420],
    ["C", 90, 360, 160, 430, 240, 390],
    ["C", 320, 350, 320, 360, box.width, 372],
    ["L", box.width, floor, 0, floor],
    ["Z"],
  ],
  front: [
    ["M", 0, 470],
    ["C", 80, 500, 170, 440, box.width, 486],
    ["L", box.width, floor, 0, floor],
    ["Z"],
  ],
};

/** A fir with its foot at `x`, `y`, 38 units tall at `size` 1. */
const fir = (x: number, y: number, size: number): Path => {
  const at = (...points: ReadonlyArray<number>) =>
    points.map((value, index) => (index % 2 === 0 ? x : y) + value * size);

  return [
    ["M", ...at(0, -34)],
    ["L", ...at(11, -12, -11, -12)],
    ["Z"],
    ["M", ...at(0, -24)],
    ["L", ...at(15, 4, -15, 4)],
    ["Z"],
  ];
};

const firs = [fir(40, 430, 1.5), fir(74, 424, 1), fir(286, 420, 1.7), fir(322, 424, 1.1)].flat();

/** Snowflakes over the sky, always in the same places: their middle and radius. */
const flakes = Array.from({ length: 26 }, (_, index) => ({
  x: (index * 83) % box.width,
  y: (index * 137) % 400,
  r: 1.6 + (index % 3),
}));

/** `x` in the picture's `tile`th repetition, every other one mirrored, so the hills run on. */
const across = (x: number, tile: number) => tile * box.width + (tile % 2 === 0 ? x : box.width - x);

const repeated = (path: Path, tiles: number) =>
  Array.from({ length: tiles }, (_, tile) =>
    path
      .map(
        ([command, ...values]) =>
          command +
          values
            .map((value, index) => String(index % 2 === 0 ? across(value, tile) : value))
            .join(" "),
      )
      .join(""),
  ).join("");

const snowfall = (tiles: number) =>
  Array.from({ length: tiles }, (_, tile) =>
    flakes.map(({ x, y, r }) => Sticker.circle(across(x, tile), y, r)).join(""),
  ).join("");

/** The lines' heights by their font sizes, and the last day's size by the name's. */
const line = { name: 1.22, until: 1.4 };
const share = 0.68;

/** Narrower than this, "Weihnachts-" would have to shrink out of sight. */
const widest = 90;

type Closure = Extract<WeekItem.Span, { readonly kind: "closure" }>;

/**
 * Days without school as one picture across their columns, with the closure's name and its last day.
 * A single day's column is too narrow for the words, so there they run upwards, until it has grown.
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
  const upright = width < widest;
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

  // A picture wider than it is tall repeats its hills instead of growing them behind the title.
  const tiles = Math.max(1, Math.round((width * box.height) / (height * box.width)));

  const scene = HolidayArt.isWinter(closure.art)
    ? [
        { d: repeated(hills.back, tiles), fill: color.snowFar },
        { d: repeated(firs, tiles), fill: color.fir },
        { d: repeated(hills.front, tiles), fill: color.snow },
        { d: snowfall(tiles), fill: color.snow },
      ]
    : [
        { d: repeated(hills.back, tiles), fill: color.meadowFar },
        { d: repeated(firs, tiles), fill: color.fir },
        { d: repeated(hills.front, tiles), fill: color.meadow },
      ];

  return (
    <View
      accessible
      accessibilityLabel={`${closure.name}, ${closure.until}`}
      style={[styles.picture, { height, backgroundColor: color.sky }]}
    >
      <Vector
        width="100%"
        height="100%"
        viewBox={`0 0 ${String(tiles * box.width)} ${String(box.height)}`}
        preserveAspectRatio="xMidYMax slice"
        paths={scene}
        style={styles.scene}
      />
      <View style={[styles.art, { marginLeft: -art / 2 }]}>
        <Drawing xml={HolidayArt.drawings[closure.art]} size={art} />
      </View>
      <View
        style={
          upright
            ? [styles.upright, { height: length }]
            : [styles.words, { width: room, marginLeft: -room / 2 }]
        }
      >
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
  // As wide as its columns, also while they grow. Its words and the sticker stay in the middle.
  picture: { width: "100%", borderRadius: Tokens.radius.tile, overflow: "hidden" },
  scene: { position: "absolute", top: 0, left: 0 },
  art: { position: "absolute", bottom: 58, left: "50%" },
  words: { position: "absolute", top: Tokens.space.xxl, left: "50%" },
  upright: {
    position: "absolute",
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
