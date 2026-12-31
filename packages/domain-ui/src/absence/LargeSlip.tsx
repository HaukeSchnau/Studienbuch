import { type Absence, type CivilTime, DateText, Signature } from "@stu/core";
import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Frame } from "@stu/ui/Frame";
import { Link } from "@stu/ui/Link";
import { Paper, ruledLine, rules } from "@stu/ui/Paper";
import { Press } from "@stu/ui/Press";
import { StampMark } from "@stu/ui/StampMark";
import { MostScale, Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useConfetti } from "@stu/ui/useConfetti";
import { useLargeFont } from "@stu/ui/useLargeText";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type Ref,
  use,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  type LayoutChangeEvent,
  ScrollView,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { SignatureView } from "../signature/SignatureView.tsx";
import { StatusArt } from "../status/StatusArt.ts";
import type { NamedSigner, Slip } from "./AbsenceSlip.tsx";
import { AbsenceText } from "./AbsenceText.ts";
import { confetti, useJoined } from "./Paperwork.tsx";
import { Stamp } from "./Stamp.tsx";
import { useBack } from "./useStamped.ts";
import { WholeLines } from "./WholeLines.ts";

export interface LargeSlipProps {
  readonly slip: Pick<Slip, "days" | "lessons" | "reason" | "brief" | "waiting">;
  /**
   * Words under the slip's day and lessons, such as whose signature it is about to get, in `small` sizes too.
   * They are `grows` times as large as usual.
   */
  readonly words?: (small: boolean, grows: number) => ReactNode;
  /**
   * The page around it doesn't scroll, so its own words do, and what is below them never moves under a
   * finger that draws.
   */
  readonly still?: boolean;
  /** It takes all the height its page has left. */
  readonly fills?: boolean;
  /** Points it is high at least. */
  readonly least?: number;
  /** What one of its lines grew into. It spares the head more room with each `step` (`useCrowded`). */
  readonly field?: (step: number) => ReactNode;
  /** The rest of the sheet. */
  readonly children?: ReactNode;
}

/**
 * An absence as a whole page: the ruled slip of `AbsenceSlip`, with its day, its lessons, its reason and its
 * courses at the top. Below stand its lines (`SlipLines`) or the field that one of them grew into
 * (`SignatureField`).
 */
export function LargeSlip({
  slip,
  words,
  still = false,
  fills = false,
  least,
  field,
  children,
}: LargeSlipProps) {
  const { color } = Theme.useTheme();
  const { line: usual, under, scale, low, large } = useSlipLines();
  const { reason, brief, lessons, waiting, days } = slip;
  const { width, height } = Frame.useFrame();
  const { step, onCrowded } = useCrowded(`${width} ${height} ${scale}`);
  const tight = step > 0;
  // Where the field needs the room more than the head, that takes the small slip's sizes and grows less.
  const small = fills && (low || large || tight);
  const most = Math.max(1, signingScale - 0.25 * step);
  const grows = small ? Math.min(scale, most) : scale;
  const line = small ? Math.round(ruledLine * grows) : usual;
  // Where not all of them stand above a field, the first do: the day and whose signature it is, then the rest.
  const wordsFirst = still && (large || tight);

  const head = (
    <View style={[styles.head, small ? styles.close : null]}>
      <HeadRow line={line}>
        <SlipText
          header={1}
          size={small ? 17 : 27}
          scale={grows}
          least={17}
          line={line}
          heavy
          color={color.paperInk}
        >
          {AbsenceText.long(days)}
        </SlipText>
      </HeadRow>
      {wordsFirst ? words?.(small, grows) : null}
      <HeadRow line={line}>
        <SlipText size={small ? 15 : 16.5} scale={grows} line={line} color={color.paperSoft}>
          {`${AbsenceText.lessons(lessons)}${reason === undefined ? "" : `, ${reason}`}${
            reason !== undefined && /[.!?…]$/u.test(reason) ? "" : "."
          }${step === lastStep ? "" : ` ${brief.join(", ")}`}${waiting ? " · wartet auf Verbindung" : ""}`}
        </SlipText>
      </HeadRow>
      {wordsFirst ? null : words?.(small, grows)}
    </View>
  );

  return (
    <MostScale value={small ? most : mostScale}>
      <Paper
        style={[
          styles.sheet,
          fills ? styles.fills : null,
          { minHeight: least, backgroundColor: color.paper },
          rules(color.paperRule, line, (small ? close : top) - under),
        ]}
      >
        {/* Another order or size has other rows, so what the old ones measured goes with them. */}
        {still ? (
          <ScrollingHead key={`${wordsFirst} ${small} ${step}`} onCrowded={onCrowded}>
            {head}
          </ScrollingHead>
        ) : (
          head
        )}
        {field?.(step)}
        {children}
      </Paper>
    </MostScale>
  );
}

/** What the rows of a head that scrolls tell about themselves. `undefined` where it doesn't scroll. */
const Rows = createContext<((id: string, row: WholeLines.Row) => void) | undefined>(undefined);

/**
 * One text of the slip's head, directly below the ones before it. Its lines are about `line` points high at
 * the reader's text size.
 */
export function HeadRow({
  line,
  style,
  children,
}: {
  readonly line: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const tell = use(Rows);
  const id = useId();

  return (
    <View
      onLayout={({ nativeEvent: { layout } }) =>
        tell?.(id, { top: layout.y, height: layout.height, line })
      }
      style={style}
    >
      {children}
    </View>
  );
}

/**
 * How far a head that is too high for a page of this `size` gives way (`onCrowded`). First it takes small sizes
 * and the field's spare room, then its words grow less, at last not at all. Only then it leaves out the
 * courses, all of them, as whoever signs would take half a list for the whole. It stays so until the page has
 * another size, because it fits then and would only grow again.
 */
export function useCrowded(size: string) {
  const [at, setAt] = useState({ size, step: 0 });
  const step = at.size === size ? at.step : 0;

  return { step, onCrowded: () => setAt({ size, step: Math.min(step + 1, lastStep) }) };
}

/** The head where it may not all fit. It scrolls, and ends with a whole line. */
function ScrollingHead({
  onCrowded,
  children,
}: {
  /** Not all of it fits. */
  readonly onCrowded: () => void;
  readonly children: ReactNode;
}) {
  const { all, ends, onRoom, onAll, onRow } = useWholeLines(onCrowded);

  return (
    // Not its `flexBasis`, which the phones' layout engine takes once: the head kept the height it opened with.
    <View onLayout={onRoom} style={[styles.part, { height: all }]}>
      <ScrollView onContentSizeChange={onAll} style={[styles.scrolls, { height: ends }]}>
        <Rows value={onRow}>{children}</Rows>
      </ScrollView>
    </View>
  );
}

/**
 * How much of a text that scrolls shows, so that it ends with a whole line (`WholeLines`). `onCrowded` hears
 * of it where that isn't all.
 */
export function useWholeLines(onCrowded: () => void) {
  const [{ all, room }, setHeights] = useState<WholeLines.Heights>({});
  const [rows, setRows] = useState<Readonly<Record<string, WholeLines.Row>>>({});
  const crowded = room !== undefined && all !== undefined && !WholeLines.fits({ all, room });
  const tell = useStableCallback(onCrowded);

  useEffect(() => {
    if (crowded) tell();
  }, [crowded, tell]);

  return {
    /** How high all of it is, `undefined` until it is laid out. */
    all,
    /** `undefined` where all of it has room. */
    ends: crowded ? WholeLines.fit(Object.values(rows), room) : undefined,
    onRoom: ({ nativeEvent }: LayoutChangeEvent) =>
      setHeights((was) => ({ ...was, room: nativeEvent.layout.height })),
    onAll: (_width: number, height: number) => setHeights((was) => WholeLines.became(was, height)),
    onRow: (id: string, row: WholeLines.Row) => setRows((others) => ({ ...others, [id]: row })),
  };
}

/**
 * Words on the slip's lines, a whole number of them high. They work out their size themselves, because Android
 * limits how far letters grow (`MostScale`) and not the room between their lines.
 */
export function SlipText({
  size,
  least = 13,
  heavy = false,
  header,
  color,
  beside = 0,
  line,
  scale,
  children,
}: {
  readonly size: number;
  /** A long word makes the text smaller, down to this. */
  readonly least?: number;
  readonly heavy?: boolean;
  /** It is a heading, of this level. */
  readonly header?: 1 | 2;
  readonly color: string;
  /** Points beside it that something else takes. */
  readonly beside?: number;
  /** Points from one of its lines to the next, where that isn't the slip's own. */
  readonly line?: number;
  /** How many times its `size` it is, where that isn't the slip's own. */
  readonly scale?: number;
  readonly children: string;
}) {
  const { line: usual, scale: grown, room } = useSlipLines();

  return (
    <Text
      accessibilityRole={header === undefined ? undefined : "header"}
      aria-level={header}
      weight={heavy ? "black" : "bold"}
      allowFontScaling={false}
      // `whole` makes each word fit a line, so none needs to break.
      android_hyphenationFrequency="none"
      style={{
        fontSize: TextWidth.whole(children, heavy ? "900" : "700", {
          size: size * (scale ?? grown),
          least,
          room: room - beside,
        }),
        lineHeight: line ?? usual,
        color,
      }}
    >
      {children}
    </Text>
  );
}

export interface SlipLinesProps {
  /** With the signatures nobody needs any more. They stand last. */
  readonly slip: Slip;
  readonly today: CivilTime.PlainDate;
  /** No other page covers this one. What changed under it shows once it is back (`useUncovered`). */
  readonly visible: boolean;
  /** How many stamps landed on any screen (`useStamped`). */
  readonly landed: number;
  /** A pencil was tapped. `from` is where its line is in the window. */
  readonly onSign: (signer: Absence.Signer, from: number) => void;
  /** "Entfernen", which asks first. */
  readonly onRemove: (signer: NamedSigner) => void;
  /** The stamp lands: its haptic. */
  readonly onStamp: () => void;
  /** The next line with a pencil, where the stamp falls now, or a line that offers "Entfernen". It may lie out of view. */
  readonly onReveal: (place: ComponentRef<typeof View>) => void;
}

/**
 * A line of the large slip per person: a pencil where a signature is missing, else the signature, which
 * offers "Entfernen" once it is tapped. The last one brings the stamp.
 */
export function SlipLines({
  slip: now,
  today,
  visible,
  landed,
  onSign,
  onRemove,
  onStamp,
  onReveal,
}: SlipLinesProps) {
  const { value: slip, back } = useUncovered(now, visible);
  const { line, scale } = useSlipLines();
  const { burst, layer } = useConfetti();
  const [open, setOpen] = useOpenLine();
  const signed = slip.signers.filter(({ status }) => status === "Signed");

  const joined = useJoined(
    slip.signers.flatMap(({ drawn }) => (drawn === undefined ? [] : [drawn.id])),
  );

  const next = useNextLine(signed.length, onReveal);
  const stampPlace = useRef<ComponentRef<typeof View>>(null);

  const stamp = useStampFall({ excused: slip.excused, back, landed }, () => {
    if (stampPlace.current !== null) onReveal(stampPlace.current);
  });

  const needed = slip.signers.filter(({ status }) => status !== "Void");
  const lines = [...needed, ...slip.signers.filter(({ status }) => status === "Void")];
  const nextDue = needed.find(({ due }) => due);
  const byClassTeacher = needed.some(({ whose }) => whose === "classTeacher");

  return (
    <View style={[styles.lines, { paddingTop: line }]}>
      {lines.map((signer) => {
        const key = lineOf(signer);

        return (
          <SlipLine
            // Two courses can have one name, as two the device no longer holds.
            key={key}
            ref={signer === nextDue ? next : undefined}
            signer={signer}
            today={today}
            order={
              signer.whose === "parent" && signer.status === "Missing"
                ? SignatureText.order(byClassTeacher)
                : undefined
            }
            arrives={signer.drawn !== undefined && joined(signer.drawn.id)}
            open={signer.drawn !== undefined && open === signer.drawn.id}
            onOpen={() => setOpen(open === signer.drawn?.id ? undefined : signer.drawn?.id)}
            onSign={(from) => {
              // As the page comes back, a line shows its pencil a moment longer than it is due.
              if (visible && now.signers.some((each) => each.due && lineOf(each) === key))
                onSign(signer.signer, from);
            }}
            onRemove={() => onRemove(signer)}
            onReveal={onReveal}
          />
        );
      })}
      {/* There before the stamp, so Android and the browser read it out as it lands. */}
      <View
        ref={stampPlace}
        pointerEvents="none"
        accessibilityLiveRegion="polite"
        style={[styles.stampPlace, { height: line }]}
      >
        <View style={[styles.stamp, { bottom: overhang * scale }]}>
          {stamp === "None" ? null : stamp === "Lies" ? (
            <StampMark large landed>
              {stamped}
            </StampMark>
          ) : (
            <Stamp
              large
              text={stamped}
              spoken={`Fehlzeit ${AbsenceText.spoken(slip.days, today)}, entschuldigt`}
              onLand={(from) => {
                onStamp();
                burst(from, { colors: confetti, count: 26, power: 0.9 });
              }}
            />
          )}
        </View>
      </View>
      {layer}
    </View>
  );
}

/** One line per signer. */
const lineOf = ({ signer }: NamedSigner) =>
  signer._tag === "Teacher" ? signer.courseId : signer._tag;

const stamped = "entschuldigt";

/** Milliseconds a new signature takes to write itself, and what the page has to scroll to the stamp. */
const writes = 650;
const comes = 250;

/** One person's line, with their signature or the pencil that waits for it. */
function SlipLine({
  ref,
  signer: { name, teacher, whose, drawn, due, status },
  today,
  order,
  arrives,
  open,
  onOpen,
  onSign,
  onRemove,
  onReveal,
}: {
  readonly ref: Ref<ComponentRef<typeof View>> | undefined;
  readonly signer: NamedSigner;
  readonly today: CivilTime.PlainDate;
  /** Who signs before whom, on the parents' empty line. */
  readonly order: string | undefined;
  /** The signature was given just now, so it writes itself. */
  readonly arrives: boolean;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onSign: (from: number) => void;
  readonly onRemove: () => void;
  readonly onReveal: SlipLinesProps["onReveal"];
}) {
  const { color } = Theme.useTheme();
  const { line, under, scale, large, room } = useSlipLines();
  const rule = useRef<ComponentRef<typeof View>>(null);
  const signed = useRevealed(open, onReveal);
  const counts = status === "Signed";
  const field = { height: 2 * line - under };

  // Beside the signature stands "Entfernen", or the pencil for a new one.
  const left = room < 300 ? 0 : Tokens.space.xxl + Tokens.space.xs;

  const width = Math.min(
    field.height * (Signature.box.width / Signature.box.height),
    room - left - (large ? 0 : removeRoom),
  );

  const names = (
    <View style={[styles.names, large ? null : styles.beside, { minHeight: line }]}>
      <SlipText
        size={15.5}
        heavy={due}
        beside={large || drawn === undefined ? 0 : dateRoom * scale}
        color={due ? color.paperInk : color.paperSoft}
      >
        {name}
      </SlipText>
      {drawn === undefined ? null : (
        <SlipText size={14} color={color.paperSoft}>
          {DateText.short(drawn.signedOn, today)}
        </SlipText>
      )}
    </View>
  );

  const pencil = <Drawing xml={StatusArt.pencil} size={46} />;

  const sign = {
    accessibilityRole: "button",
    // With the teacher's name, which helps to find the right one.
    accessibilityLabel: `Unterschreiben lassen: ${teacher === undefined ? "" : `${teacher}, `}${SignatureText.short(whose)}`,
    onPress: () => {
      if (rule.current !== null) onSign(rule.current.getBoundingClientRect().top);
    },
  } as const;

  const ruled = (
    <View
      ref={rule}
      style={[
        styles.rule,
        { backgroundColor: color.paperInk },
        due || counts ? null : styles.faint,
      ]}
    />
  );

  return (
    <View ref={ref}>
      {drawn !== undefined ? (
        // With its signature in view, nobody takes "Entfernen" for the next line's.
        <View ref={signed}>
          <Press
            accessibilityRole="button"
            accessibilityLabel={`${SignatureText.of(whose)}, ${DateText.short(drawn.signedOn, today)}`}
            aria-expanded={open}
            onPress={onOpen}
            style={styles.pressable}
          >
            <View style={[styles.field, field, { paddingLeft: left }]}>
              <Written arrives={arrives} width={width}>
                <View style={[{ width }, counts ? null : styles.pale]}>
                  <SignatureView strokes={drawn.strokes} ink={color.paperInk} />
                </View>
              </Written>
            </View>
            {ruled}
            {names}
          </Press>
          {due ? (
            <Press {...sign} style={[styles.again, styles.pressable, field]}>
              {pencil}
            </Press>
          ) : null}
          {counts ? null : (
            <SlipText size={14.5} color={color.danger}>
              {status === "Again" ? AbsenceText.signsAgain : AbsenceText.countsNoMore}
            </SlipText>
          )}
          {open ? (
            <View style={large || due ? styles.removeBelow : [styles.remove, field]}>
              <Link
                label="Entfernen"
                tone="danger"
                variant="subhead"
                aria-label={`${SignatureText.of(whose)} entfernen`}
                onPress={onRemove}
              />
            </View>
          ) : null}
        </View>
      ) : due ? (
        <>
          <Press {...sign} style={styles.pressable}>
            <View style={[styles.field, field]}>{pencil}</View>
            {ruled}
            {names}
          </Press>
          {order === undefined ? null : (
            <View pointerEvents="none" style={[styles.order, field]}>
              <Text variant="footnote" weight="bold" style={{ color: color.paperSoft }}>
                {order}
              </Text>
            </View>
          )}
        </>
      ) : (
        <View accessible role="img" aria-label={`${SignatureText.of(whose)} fehlt`}>
          <View style={field} />
          {ruled}
          {names}
        </View>
      )}
    </View>
  );
}

/** A signature that writes itself from left to right, once. */
function Written({
  arrives,
  width,
  children,
}: {
  readonly arrives: boolean;
  readonly width: number;
  readonly children: ReactNode;
}) {
  return arrives ? (
    <View style={{ width }}>
      <Arrive from="written" duration={writes} style={styles.written}>
        {children}
      </Arrive>
    </View>
  ) : (
    children
  );
}

/**
 * `value` as it was before another page covered this one, until this one is `back` (`useBack`). So what was
 * signed there changes in sight.
 */
export function useUncovered<A>(value: A, visible: boolean) {
  const back = useBack(visible);
  const [held, setHeld] = useState(value);

  if (back && held !== value) setHeld(value);

  return { value: back ? value : held, back };
}

/** The signature that offers "Entfernen", by its id. A new one on the same line offers nothing yet. */
export function useOpenLine() {
  return useState<string | undefined>(undefined);
}

/**
 * The slip's stamp: it "Lies" there if the page opened with it, and "Falls" on a slip that is excused now,
 * once the last signature has written itself. `onComing` hears of it a moment before. It waits until the
 * page is `back` (`useUncovered`), and lies there if one `landed` on another screen meanwhile.
 */
export function useStampFall(
  {
    excused,
    back,
    landed,
  }: { readonly excused: boolean; readonly back: boolean; readonly landed: number },
  onComing: () => void,
) {
  const still = useReducedMotion();
  const come = useStableCallback(onComing);
  const [stamp, setStamp] = useState<"None" | "Lies" | "Falls">(excused ? "Lies" : "None");
  const [known, setKnown] = useState(landed);

  // A signature was removed, so its next stamp falls.
  if (!excused && stamp !== "None") setStamp("None");

  if (back && known !== landed) {
    setKnown(landed);

    if (excused && stamp === "None") setStamp("Lies");
  }

  const waits = back && excused && stamp === "None";

  useEffect(() => {
    if (!waits) return;

    const coming = setTimeout(come, still ? 0 : writes);
    const falling = setTimeout(() => setStamp("Falls"), still ? 0 : writes + comes);

    return () => {
      clearTimeout(coming);
      clearTimeout(falling);
    };
  }, [waits, still, come]);

  return stamp;
}

/** The ref of what shows while `open`. `onReveal` hears of it each time it opens. */
export function useRevealed(open: boolean, onReveal: SlipLinesProps["onReveal"]) {
  const shown = useRef<ComponentRef<typeof View>>(null);

  const tell = useStableCallback(() => {
    if (shown.current !== null) onReveal(shown.current);
  });

  useEffect(() => {
    if (open) tell();
  }, [open, tell]);

  return shown;
}

/** The ref of the next line with a pencil. `onReveal` hears of it each time there is one signature more. */
export function useNextLine(signed: number, onReveal: SlipLinesProps["onReveal"]) {
  const next = useRef<ComponentRef<typeof View>>(null);
  const was = useRef(signed);

  const tell = useStableCallback(() => {
    if (next.current !== null) onReveal(next.current);
  });

  useEffect(() => {
    if (signed > was.current) tell();

    was.current = signed;
  }, [signed, tell]);

  return next;
}

/**
 * The slip's measure at the reader's text size: from one rule to the next, the text's scale and the room a
 * line has. Texts scale themselves, because the phones scale a font and its line by different curves.
 */
export function useSlipLines() {
  const { fontScale } = useWindowDimensions();
  const { width, height } = Frame.useFrame();
  const large = useLargeFont();
  const scale = Math.min(fontScale, mostScale);
  const low = height < lowPage;

  return {
    line: Math.round((large || low ? 30 : 36) * scale),
    /** A page as low as a small phone's. */
    low,
    /** The rule lies closer under the letters than their line's own end. */
    under: Math.round(4 * scale),
    scale,
    large,
    room: Math.min(width - 2 * Tokens.layout.gutter, slipWidth) - 2 * margin,
  };
}

/** Text on the slip grows to this. Beyond, "Klassenlehrkraft" would no longer fit a phone. */
const mostScale = 2;

/** On a page with a field, words grow to this, or less where they don't all fit (`useCrowded`). */
export const signingScale = 1.5;

/** The step at which the slip's head leaves out the courses (`useCrowded`). */
export const lastStep = 3;

/** Below this height a page's lines stand closer, so somebody who signs still sees the button. */
const lowPage = 700;

/** Points a large slip is wide at most, as on a tablet. */
export const slipWidth = 640;

/** From the sheet's edge to what is written on it. */
const margin = Tokens.space.xl;

/** From the sheet's top to its first line. */
const top = Tokens.space.lg + Tokens.space.xs;

/** The same on a low page with a field. */
const close = Tokens.space.sm;

/** How far the turned stamp's corner hangs below it. */
const overhang = Tokens.space.md + Tokens.space.xxs;

/** What "Entfernen" takes at a line's right. */
const removeRoom = 84;

/** What a signature's day takes there, at the usual text size. */
const dateRoom = 84;

const corner = 26;

const styles = StyleSheet.create({
  // A line on its way into the field stays on the paper.
  fills: { flexGrow: 1, flexShrink: 1, overflow: "hidden", paddingBottom: 0 },
  sheet: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: Tokens.space.sm,
    borderTopRightRadius: corner,
    borderBottomRightRadius: 4,
    boxShadow: "0 2px 0 rgba(32, 55, 85, 0.06), 0 18px 34px -16px rgba(32, 55, 85, 0.45)",
  },
  part: { flexGrow: 0, flexShrink: 1 },
  scrolls: { flexGrow: 0 },
  head: { paddingTop: top, paddingHorizontal: margin },
  close: { paddingTop: close },
  lines: { paddingHorizontal: margin },
  pressable: { cursor: "pointer" },
  field: { justifyContent: "flex-end" },
  // Over the paper's own line, whose room it leaves as it is.
  rule: { height: Tokens.space.xxs, marginBottom: -Tokens.space.xxs, opacity: 0.65 },
  faint: { opacity: 0.3 },
  // Still dark enough to tell whose it is. The words below say what it means.
  pale: { opacity: 0.65 },
  names: { justifyContent: "space-between" },
  beside: { flexDirection: "row", alignItems: "center" },
  written: { overflow: "hidden" },
  again: { position: "absolute", right: 0, top: 0, justifyContent: "flex-end" },
  remove: { position: "absolute", right: 0, top: 0, justifyContent: "flex-end" },
  removeBelow: { flexDirection: "row", justifyContent: "flex-end" },
  order: {
    position: "absolute",
    left: Tokens.space.xxxl + Tokens.space.sm,
    right: 0,
    top: 0,
    justifyContent: "center",
  },
  stampPlace: { position: "absolute", left: 0, right: Tokens.layout.margin, top: 0 },
  // It hangs from its lower edge, above the first line, and reaches up over the lessons, so it never lies on
  // a signature. In a box as low as that line the phones would cut its word.
  stamp: { position: "absolute", right: 0 },
});
