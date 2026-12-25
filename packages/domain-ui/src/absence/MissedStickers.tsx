import { Checkable } from "@stu/ui/Checkable";
import { StandOut } from "@stu/ui/StandOut";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { AbsenceText } from "./AbsenceText.ts";

/** A lesson of the one day, or a course's lessons over several. */
export interface Missable {
  readonly id: string;
  readonly subject: string;
  /** The subject below its sticker, such as "Mathe". */
  readonly brief: string;
  readonly mark: SubjectMark.Mark;
  readonly lessons: number;
  /** Another absence already holds it. */
  readonly recorded: boolean;
  readonly picked: boolean;
}

export interface MissedStickersProps {
  readonly missable: ReadonlyArray<Missable>;
  readonly onPick: (id: string, picked: boolean) => void;
}

/** What the days held, a sticker each: every one starts as missed, and a tap puts it away. */
export function MissedStickers({ missable, onPick }: MissedStickersProps) {
  const { color } = Theme.useTheme();

  return (
    <View role="group" aria-label="Fächer, in denen du gefehlt hast" style={styles.stickers}>
      {missable.map(({ id, subject, brief, mark, lessons, recorded, picked }) => (
        <Checkable
          key={id}
          kind="checkbox"
          checked={picked}
          disabled={recorded}
          label={`${subject}, ${recorded ? "Schon eingetragen" : AbsenceText.lessons(lessons)}`}
          onPress={() => onPick(id, !picked)}
          style={() => styles.sticker}
        >
          <View style={styles.art}>
            <StandOut out={picked}>
              {mark.art === undefined ? (
                <SubjectMarker mark={mark} size={art} />
              ) : (
                <SubjectSticker art={mark.art} size={art} grey={!picked} />
              )}
            </StandOut>
          </View>
          <Text
            variant="footnote"
            weight={picked ? "black" : "bold"}
            style={[styles.name, { color: picked ? color.ink : color.inkSoft }]}
          >
            {brief}
          </Text>
        </Checkable>
      ))}
    </View>
  );
}

const art = 50;

const styles = StyleSheet.create({
  stickers: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center" },
  sticker: {
    minWidth: 70,
    alignItems: "center",
    paddingBottom: Tokens.space.xs,
    paddingHorizontal: Tokens.space.xs,
    borderRadius: Tokens.radius.cell,
  },
  art: { height: 60, alignItems: "center", justifyContent: "center" },
  name: { textAlign: "center" },
});
