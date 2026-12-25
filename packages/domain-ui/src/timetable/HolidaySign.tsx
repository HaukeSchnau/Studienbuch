import { Drawing } from "@stu/ui/Drawing";
import { SubjectBlob } from "@stu/ui/SubjectBlob";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Rider } from "@stu/ui/Trail";
import type { Crowd } from "@stu/ui/wave";
import { StyleSheet, View } from "react-native";

import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { DayArt } from "./DayArt.ts";
import type { DayLine } from "./DayLine.ts";
import { HolidayArt } from "./HolidayArt.ts";

/** One of the holidays' days on the wave: "Heute", "Silvester" or "Schule", by its sticker. */
export function HolidaySign({
  sign: { name, date, brief, sign },
  x,
  slot,
  top,
  crowd,
  snow,
  scale,
  delay,
}: {
  readonly sign: DayLine.Holidays["signs"][number];
  readonly x: number;
  readonly slot: number;
  /** Where its label starts under the wave's top. */
  readonly top: number;
  readonly crowd: Crowd;
  /** Its label stands on snow, which is pale in both schemes. */
  readonly snow: boolean;
  readonly scale: number;
  readonly delay: number;
}) {
  const { color } = Theme.useTheme();
  // On the dark scheme's snow only the full ink reads, so the date has it too.
  const ink = snow ? Tokens.color.light.ink : color.ink;
  const room = slot - 2;
  const title = TextWidth.fit({ texts: [name] }, "800", { size: 14.5 * scale, room });

  const when = TextWidth.fit({ texts: [date, brief ?? date] }, "700", { size: 13 * scale, room });

  return (
    <View
      accessible
      accessibilityLabel={`${name}, ${date}`}
      style={[styles.sign, { left: x - slot / 2, width: slot }]}
    >
      {sign === undefined ? null : (
        <Rider x={x} crowd={crowd} delay={delay}>
          <Art sign={sign} size={crowd.size} />
        </Rider>
      )}
      <View style={[styles.label, { top }]}>
        <Text
          allowFontScaling={false}
          weight="heavy"
          numberOfLines={1}
          style={{ color: ink, fontSize: title.size, lineHeight: lines.name * scale }}
        >
          {title.text}
        </Text>
        <Text
          allowFontScaling={false}
          weight="bold"
          numberOfLines={1}
          style={{
            color: snow ? ink : color.inkSoft,
            fontSize: when.size,
            lineHeight: lines.date * scale,
          }}
        >
          {when.text}
        </Text>
      </View>
    </View>
  );
}

const lines = { name: 18, date: 16 };

/** How high a label is under the wave's line. */
export const signHeight = (scale: number) => (lines.name + lines.date + 4) * scale;

function Art({ sign, size }: { readonly sign: DayLine.Sign; readonly size: number }) {
  const { subject } = Theme.useTheme();

  switch (sign) {
    case "tree":
      return <Drawing xml={DayArt.tree} size={size} />;
    case "calendar":
      return <Drawing xml={DayArt.calendar} size={size} />;
    case "rocket":
    case "snowman":
      return <Drawing xml={HolidayArt.drawings[sign]} size={size} />;
    default:
      return sign.art === undefined ? (
        <SubjectBlob
          drawing={undefined}
          label={sign.letters}
          tint={subject[sign.slot].tint}
          ink={subject[sign.slot].text}
          seed={sign.seed}
          size={size}
        />
      ) : (
        <SubjectSticker art={sign.art} size={size} />
      );
  }
}

const styles = StyleSheet.create({
  sign: { position: "absolute", top: 0, bottom: 0, pointerEvents: "none" },
  label: { position: "absolute", left: 0, right: 0, alignItems: "center" },
});
