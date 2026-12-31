import type { Absence, CivilTime } from "@stu/core";
import { Drawing } from "@stu/ui/Drawing";
import { Fold } from "@stu/ui/Fold";
import { Paper, ruledLine } from "@stu/ui/Paper";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont, useLargeText } from "@stu/ui/useLargeText";
import { StyleSheet, View } from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { SignatureView } from "../signature/SignatureView.tsx";
import { StatusArt } from "../status/StatusArt.ts";
import { AbsenceText } from "./AbsenceText.ts";
import { Stamp, type StampProps } from "./Stamp.tsx";

/** One signer of an absence, with the name of a teacher's course. */
export interface SignerLine extends Absence.Signing {
  readonly whose: SignatureText.Whose;
  /** They are up next (`Absence.due`). */
  readonly due: boolean;
}

/** One absence as the list and its slip show it. */
export interface AbsenceLine {
  readonly id: string;
  readonly days: CivilTime.DateRange;
  /** `undefined` where the student gave none. */
  readonly reason: string | undefined;
  /** Over all its courses. */
  readonly lessons: number;
  /** The names of the courses it missed, such as "Mathematik". */
  readonly courses: ReadonlyArray<string>;
  /** Who has signed it and who still has to: the parent, the class teacher, the teachers by course. */
  readonly signers: ReadonlyArray<SignerLine>;
  /** Everyone who has to sign has. */
  readonly excused: boolean;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

/** A signer with what stands under their line: "Eltern", or a teacher's course, such as "Deutsch". */
export interface NamedSigner extends SignerLine {
  readonly name: string;
  /** The teacher's own name, while the timetable gives one. Only read out, and only until they signed. */
  readonly teacher?: string | undefined;
}

/** An absence as a slip of paper. */
export interface Slip extends AbsenceLine {
  /** Its courses on a narrow line, such as "Mathe". */
  readonly brief: ReadonlyArray<string>;
  /** On the small slip without those nobody needs any more (`Absence.Signing`), on the large one with them. */
  readonly signers: ReadonlyArray<NamedSigner>;
}

export interface AbsenceSlipProps {
  readonly slip: Slip;
  readonly today: CivilTime.PlainDate;
  /** Degrees it lies turned by. */
  readonly tilt?: number;
  /** The absence's own page: the same slip, large, with its reason and the way to delete it. */
  readonly onOpen?: (() => void) | undefined;
  /** The page a signer who is up next signs on. */
  readonly onSign: (signer: Absence.Signer) => void;
  readonly onStamp: StampProps["onLand"];
  /** Its day is the chosen one in the calendar beside it. `undefined` where there is none. */
  readonly marked?: boolean | undefined;
  /** All its lines stand side by side, on a page as wide as an open phone. */
  readonly inLine?: boolean | undefined;
  /**
   * One of several under a whole one: its day, and how many signatures it lacks. It unfolds once it is the
   * first. `undefined` where every slip is whole.
   */
  readonly short?: boolean | undefined;
}

/**
 * An absence as the ruled slip a student hands around: its day, the lessons it missed and one line per
 * signature. A pencil lies on each line that can be signed now. Once all are in, the stamp lands.
 */
export function AbsenceSlip({
  slip,
  today,
  tilt = 0,
  onOpen,
  onSign,
  onStamp,
  marked,
  inLine = false,
  short,
}: AbsenceSlipProps) {
  const { color } = Theme.useTheme();
  const room = useLineRoom(slip.signers.length, inLine);

  const missing = slip.signers.filter(
    ({ status }) => status === "Missing" || status === "Again",
  ).length;

  const lacks = `${String(missing)} ${missing === 1 ? "fehlt" : "fehlen"}`;
  const counted = short === true && !slip.excused;

  const words = (
    <>
      <Text variant="headline" weight="heavy" style={[styles.line, { color: color.paperInk }]}>
        {AbsenceText.long(slip.days)}
      </Text>
      <Text variant="subhead" weight="bold" style={[styles.line, { color: color.paperSoft }]}>
        {slip.brief.join(", ")}
        {slip.waiting ? " · wartet auf Verbindung" : ""}
      </Text>
    </>
  );

  const head = counted ? (
    <View style={styles.counted}>
      <View style={styles.words}>{words}</View>
      <Drawing xml={StatusArt.pencil} size={28} />
      <Text variant="callout" weight="heavy" style={{ color: color.paperInk }}>
        {lacks}
      </Text>
    </View>
  ) : (
    words
  );

  const signers = (
    <View style={styles.signers}>
      {slip.signers.map((signer) => (
        <SignatureLine
          // Two courses can have one name, as two the device no longer holds.
          key={signer.signer._tag === "Teacher" ? signer.signer.courseId : signer.signer._tag}
          line={signer}
          width={room}
          onSign={() => onSign(signer.signer)}
        />
      ))}
    </View>
  );

  return (
    // The mark lies around the paper, which keeps its light colours in the dark.
    <View
      style={[
        styles.around,
        tilt === 0 ? null : { transform: [{ rotate: `${String(tilt)}deg` }] },
        marked === true ? [styles.marked, { outlineColor: color.ink }] : null,
      ]}
    >
      <Paper pattern="ruled">
        {onOpen === undefined ? (
          <View style={styles.head}>{head}</View>
        ) : (
          <Press
            accessibilityRole="button"
            accessibilityLabel={`Fehlzeit ${AbsenceText.spoken(slip.days, today)}: ${slip.courses.join(", ")}${counted ? `, ${lacks.replace(" ", " Unterschriften ").replace("1 Unterschriften", "1 Unterschrift")}` : ""}`}
            // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
            aria-pressed={marked}
            accessibilityState={marked === undefined ? undefined : { selected: marked }}
            onPress={onOpen}
            style={[styles.head, styles.pressable]}
          >
            {head}
          </Press>
        )}
        {short === undefined ? signers : <Fold open={!short}>{short ? null : signers}</Fold>}
        {/* There before the stamp, so Android and the browser read it out as it lands. */}
        <View pointerEvents="none" accessibilityLiveRegion="polite" style={styles.stamp}>
          {slip.excused ? (
            <Stamp
              text="entschuldigt"
              spoken={`Fehlzeit ${AbsenceText.spoken(slip.days, today)}, entschuldigt`}
              onLand={onStamp}
            />
          ) : null}
        </View>
      </Paper>
    </View>
  );
}

/** Three lines side by side on a phone, two on the narrowest or for four, one at large text. */
const useLineRoom = (signers: number, inLine: boolean): `${number}%` => {
  const narrow = useLargeText();
  const large = useLargeFont();

  // A little less than the whole, which rounding could make too wide for its row.
  if (inLine && signers > 0) return `${(99.5 - 4 * (across(signers) - 1)) / across(signers)}%`;

  return large ? "100%" : narrow || signers < 3 || signers === 4 ? "47%" : "30%";
};

/** Few lines get no longer than three do, and more than five start a second row. */
const across = (signers: number) => Math.min(5, Math.max(4, signers));

/** One person's line to sign on, with their signature or the pencil that waits for it. */
function SignatureLine({
  line: { name, teacher, whose, drawn, due, status },
  width,
  onSign,
}: {
  readonly line: NamedSigner;
  readonly width: `${number}%`;
  readonly onSign: () => void;
}) {
  const { color } = Theme.useTheme();
  const signed = status === "Signed" && drawn !== undefined;

  const content = (
    <>
      <View style={styles.field}>
        {signed ? (
          <View style={styles.signature}>
            <SignatureView strokes={drawn.strokes} ink={color.paperInk} />
          </View>
        ) : due ? (
          <Drawing xml={StatusArt.pencil} size={42} />
        ) : null}
      </View>
      <View style={[styles.rule, { backgroundColor: color.paperInk }, due ? null : styles.faint]} />
      <Text
        variant="footnote"
        weight={due ? "black" : "bold"}
        style={[styles.name, { color: due ? color.paperInk : color.paperSoft }]}
      >
        {name}
      </Text>
    </>
  );

  return due ? (
    <Press
      accessibilityRole="button"
      // With the teacher's name, which helps to find the right one.
      accessibilityLabel={`Unterschreiben lassen: ${teacher === undefined ? "" : `${teacher}, `}${SignatureText.short(whose)}`}
      onPress={onSign}
      style={[styles.signer, styles.pressable, { width }]}
    >
      {content}
    </Press>
  ) : (
    <View
      accessible
      role="img"
      aria-label={`${SignatureText.of(whose)}${signed ? "" : " fehlt"}`}
      style={[styles.signer, { width }]}
    >
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  // The paper's own corners.
  around: { borderRadius: 4, borderBottomRightRadius: 14 },
  marked: { outlineWidth: 3, outlineStyle: "solid", outlineOffset: 2 },
  head: { minHeight: Tokens.layout.minTarget },
  line: { lineHeight: ruledLine },
  counted: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  words: { flex: 1 },
  signers: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: "4%",
    rowGap: Tokens.space.xs,
  },
  signer: { minHeight: Tokens.layout.minTarget },
  pressable: { cursor: "pointer" },
  // The pencil's tip and the signature's end stand on the line.
  field: { height: 44, justifyContent: "flex-end", overflow: "visible" },
  // As high as the field at most, on a line of any length.
  signature: { width: "100%", maxWidth: 126, alignSelf: "center" },
  rule: { height: 2, opacity: 0.55 },
  faint: { opacity: 0.3 },
  name: { textAlign: "center" },
  stamp: { position: "absolute", right: Tokens.layout.margin, top: Tokens.space.lg },
});
