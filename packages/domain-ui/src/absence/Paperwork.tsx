import type { Absence, CivilTime } from "@stu/core";
import { Fold } from "@stu/ui/Fold";
import { Springs } from "@stu/ui/Springs";
import { Sticker } from "@stu/ui/Sticker";
import { Tokens } from "@stu/ui/Tokens";
import { useConfetti } from "@stu/ui/useConfetti";
import { useRefocus } from "@stu/ui/useRefocus";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AbsenceSlip, type Slip } from "./AbsenceSlip.tsx";
import { type MissedExam, MissedExamSheet } from "./MissedExamSheet.tsx";
import type { Landed } from "./Stamp.tsx";
import { examKey } from "./useStamped.ts";

export interface PaperworkProps {
  readonly exams: ReadonlyArray<MissedExam>;
  readonly slips: ReadonlyArray<Slip>;
  readonly today: CivilTime.PlainDate;
  /** A screen reader is on. A paper that closed by itself would take its place with it, so it stays. */
  readonly reader: boolean;
  /** An absence's own page, where there is one. */
  readonly onOpen?: ((id: string) => void) | undefined;
  readonly onSign: (id: string, signer: Absence.Signer) => void;
  /** "Geklärt", or with `false` its way back. */
  readonly onSettle: (exam: MissedExam, settled: boolean) => void;
  /** A stamp lands: its haptic. */
  readonly onStamp: () => void;
  /** A stamped paper has closed (`useStamped`). */
  readonly onClosed: (paper: string) => void;
  /** The absences on the day the calendar beside has chosen. `undefined` where there is none. */
  readonly marked?: ReadonlySet<string> | undefined;
  /** What chose the marked day in the calendar, a new object each time. `undefined` while nothing did. */
  readonly asked?: object | undefined;
  /** The first marked slip, which may lie out of view, for each `asked`. */
  readonly onMarked?: ((slip: ComponentRef<typeof View>) => void) | undefined;
  /** `AbsenceSlipProps.inLine` */
  readonly inLine?: boolean | undefined;
  /** Only the first paper is whole, and slips below it are short (`AbsenceSlipProps.short`). */
  readonly brief?: boolean | undefined;
}

/**
 * How long a stamped paper lies there before it closes, in milliseconds: a Klausur as long as
 * homework offers "Rückgängig", which its sheet offers too.
 */
const rest = { slip: 1300, exam: 3600 };

/**
 * What is open, as the papers on the desk: the missed Klausuren, then the slips to sign. One that is
 * done keeps its place while its stamp rests on it, then closes.
 */
export function Paperwork({
  exams,
  slips,
  today,
  reader,
  onOpen,
  onSign,
  onSettle,
  onStamp,
  onClosed,
  marked,
  asked,
  onMarked,
  inLine,
  brief = false,
}: PaperworkProps) {
  const { burst, layer } = useConfetti();
  const joined = useJoined([...exams.map(examKey), ...slips.map(({ id }) => id)]);
  const desk = useRefocus();
  // Two absences can share a day.
  const first = slips.find(({ id }) => marked?.has(id))?.id;

  const land = (from: Landed) => {
    onStamp();
    burst(from, { colors: confetti, count: 16, power: 0.7 });
  };

  /** How the paper of `key` lies there. */
  const lying = (key: string, done: boolean, rests: number) => ({
    arrives: joined(key),
    done: done && !reader,
    rests,
    onFocusLost: desk.refocus,
    onClosed: () => onClosed(key),
  });

  return (
    <View ref={desk.ref} tabIndex={-1} style={styles.desk}>
      {exams.map((exam) => (
        <Lying key={examKey(exam)} {...lying(examKey(exam), exam.settled, rest.exam)}>
          <MissedExamSheet
            exam={exam}
            onSettle={(settled) => onSettle(exam, settled)}
            onStamp={land}
          />
        </Lying>
      ))}
      {slips.map((slip, index) => (
        <Lying
          key={slip.id}
          {...lying(slip.id, slip.excused, rest.slip)}
          asked={slip.id === first ? asked : undefined}
          onMarked={onMarked}
        >
          <AbsenceSlip
            slip={slip}
            today={today}
            tilt={index % 2 === 0 ? -0.7 : 0.6}
            onOpen={onOpen === undefined ? undefined : () => onOpen(slip.id)}
            onSign={(signer) => onSign(slip.id, signer)}
            onStamp={land}
            marked={marked?.has(slip.id)}
            inLine={inLine}
            short={brief ? exams.length + index > 0 : undefined}
          />
        </Lying>
      ))}
      {layer}
    </View>
  );
}

/** A paper on the desk, which closes once it is done and its stamp has rested. */
function Lying({
  arrives,
  done,
  rests,
  onFocusLost,
  onClosed,
  asked,
  onMarked,
  children,
}: {
  readonly arrives: boolean;
  readonly done: boolean;
  /** Milliseconds. */
  readonly rests: number;
  /** It closes with the keyboard's focus in it. */
  readonly onFocusLost: () => void;
  readonly onClosed: () => void;
  readonly asked?: PaperworkProps["asked"];
  readonly onMarked?: PaperworkProps["onMarked"];
  readonly children: ReactNode;
}) {
  const focused = useRef(false);
  const paper = useAsked(asked, onMarked);

  // Not `Fold`'s own `closesAfter`, which clips at once, and so the stamp as it falls.
  const rested = useRested(done, rests, {
    onRested: () => {
      if (focused.current) onFocusLost();
    },
    onClosed,
  });

  return (
    <Fold arrives={arrives} open={!rested}>
      <View
        ref={paper}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
        }}
        style={styles.paper}
      >
        {children}
      </View>
    </Fold>
  );
}

/** The ref of a paper that is to come into view, once for each thing that `asked` for it. */
export function useAsked(asked: PaperworkProps["asked"], onMarked: PaperworkProps["onMarked"]) {
  const paper = useRef<ComponentRef<typeof View>>(null);

  const tell = useStableCallback(() => {
    if (paper.current !== null) onMarked?.(paper.current);
  });

  useEffect(() => {
    if (asked !== undefined) tell();
  }, [asked, tell]);

  return paper;
}

/** Whether `done` has held for `rests` milliseconds, with what follows then and once `Fold` has closed. */
export function useRested(
  done: boolean,
  rests: number,
  then: { readonly onRested: () => void; readonly onClosed: () => void },
) {
  const [rested, setRested] = useState(false);

  const rest = useStableCallback(() => {
    then.onRested();
    setRested(true);
  });

  const close = useStableCallback(then.onClosed);

  useEffect(() => {
    if (!done) return;

    const resting = setTimeout(rest, rests);
    const closing = setTimeout(close, rests + Springs.takes("rowClose"));

    return () => {
      clearTimeout(resting);
      clearTimeout(closing);
      setRested(false);
    };
  }, [done, rests, rest, close]);

  return rested;
}

/** Whether a paper joined since the desk was first drawn, so that it grows into its place. */
export function useJoined(papers: ReadonlyArray<string>) {
  const [first] = useState(() => new Set(papers));

  return (paper: string) => !first.has(paper);
}

/** What a stamp on a slip throws up. */
export const confetti = [Tokens.color.light.hero, Sticker.color.greenLight, Sticker.color.yellow];

const styles = StyleSheet.create({
  // `Fold` clips a paper that closes, so its shadow and its turned corners get room beside it.
  desk: { marginHorizontal: -Tokens.layout.margin, marginTop: -Tokens.space.sm },
  // The gap below closes with it.
  paper: {
    paddingHorizontal: Tokens.layout.margin,
    paddingTop: Tokens.space.sm,
    paddingBottom: Tokens.space.sm,
  },
});
