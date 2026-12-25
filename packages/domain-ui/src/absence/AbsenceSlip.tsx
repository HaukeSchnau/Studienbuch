import type { Absence, CivilTime } from "@stu/core";
import { Drawing } from "@stu/ui/Drawing";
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
import type { AbsenceLine, SignerLine } from "./AbsenceFacts.tsx";
import { AbsenceText } from "./AbsenceText.ts";
import { Stamp, type StampProps } from "./Stamp.tsx";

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
  /** Without those nobody needs any more (`Absence.Signing`). */
  readonly signers: ReadonlyArray<NamedSigner>;
}

export interface AbsenceSlipProps {
  readonly slip: Slip;
  readonly today: CivilTime.PlainDate;
  /** Degrees it lies turned by. */
  readonly tilt?: number;
  /** The absence's own page: its reason, its signatures and the way to delete it. */
  readonly onOpen?: (() => void) | undefined;
  /** The page a signer who is up next signs on. */
  readonly onSign: (signer: Absence.Signer) => void;
  readonly onStamp: StampProps["onLand"];
}

/**
 * An absence as the ruled slip a student hands around: its day, the lessons it missed and one line per
 * signature. A pencil lies on each line that can be signed now. Once all are in, the stamp lands.
 */
export function AbsenceSlip({ slip, today, tilt = 0, onOpen, onSign, onStamp }: AbsenceSlipProps) {
  const { color } = Theme.useTheme();
  const room = useLineRoom(slip.signers.length);

  const head = (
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

  return (
    <Paper pattern="ruled" tilt={tilt}>
      {onOpen === undefined ? (
        <View style={styles.head}>{head}</View>
      ) : (
        <Press
          accessibilityRole="button"
          accessibilityLabel={`Fehlzeit ${AbsenceText.spoken(slip.days, today)}: ${slip.courses.join(", ")}`}
          onPress={onOpen}
          style={[styles.head, styles.pressable]}
        >
          {head}
        </Press>
      )}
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
  );
}

/** Three lines side by side on a phone, two on the narrowest or for four, one at large text. */
const useLineRoom = (signers: number) => {
  const narrow = useLargeText();
  const large = useLargeFont();

  return large ? "100%" : narrow || signers < 3 || signers === 4 ? "47%" : "30%";
};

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
  head: { minHeight: Tokens.layout.minTarget },
  line: { lineHeight: ruledLine },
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
