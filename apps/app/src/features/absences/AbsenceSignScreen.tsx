import { useAtom, useAtomValue } from "@effect/atom-react";
import { Absence, type CivilTime, Signature } from "@stu/core";
import type { NamedSigner, Slip } from "@stu/domain-ui/absence/AbsenceSlip";
import {
  HeadRow,
  LargeSlip,
  lastStep,
  signingScale,
  SlipText,
  slipWidth,
  useSlipLines,
} from "@stu/domain-ui/absence/LargeSlip";
import { FormProblem } from "@stu/domain-ui/refusal/FormProblem";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { SignatureField } from "@stu/domain-ui/signature/SignatureField";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { useSignatureDrawing } from "@stu/domain-ui/signature/useSignatureDrawing";
import { Button } from "@stu/ui/Button";
import { Frame } from "@stu/ui/Frame";
import { MostScale, Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Arr from "effect/Array";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, usePreventRemove, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { FieldPage, scrollsWhole } from "../../ui/PaperPage.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceGone } from "./AbsenceGone.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * The page one signer of an absence signs on: what they sign, and the field. Saving leads back
 * to the absence's signatures, so the student has the device again before the next person signs.
 */
export function AbsenceSignScreen() {
  const { id, wer } = useLocalSearchParams<{ id: string; wer?: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    // Another address is another page, so no drawing and no save goes along to it.
    onSome: (accountId) => (
      <AccountSign key={`${id} ${wer}`} accountId={accountId} id={id} asked={wer} />
    ),
  });
}

function AccountSign({
  accountId,
  id,
  asked,
}: {
  readonly accountId: string;
  readonly id: string;
  /** Whose field to show (`AbsencesRoutes.asked`). */
  readonly asked: string | undefined;
}) {
  const router = useRouter();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const teachers = useAtomValue(AbsencesState.teachers(accountId));
  const own = useOwnSave();

  const held = Option.flatMap(status, ({ today, readable, reading }) =>
    readable ? Option.map(reading, (read) => ({ today, ...read, teachers })) : Option.none(),
  );

  const here = Option.flatMap(held, ({ absences }) =>
    Arr.findFirst(absences, (each) => each.id === id),
  );

  const last = useLastHere(Option.getOrUndefined(here));

  const page = Option.map(Option.all({ held, absence: here }), ({ held: read, absence }) => ({
    today: read.today,
    notebook: read.notebook,
    absence,
    slip: AbsenceBook.largeSlip(absence, read),
  }));

  // Another device can delete it while somebody is signing. The page stays with its slip and says so.
  const gone = Option.isSome(held) && Option.isNone(here);

  const shown = Option.orElse(
    Option.map(page, ({ slip }) => slip),
    () =>
      Option.flatMap(held, (read) =>
        last === undefined ? Option.none() : Option.some(AbsenceBook.largeSlip(last, read)),
      ),
  );

  // Nobody signs here once another device has their signature, or removed the parent's before a
  // teacher's. After a save on this page, the field stays until the page has closed.
  const signer = Option.flatMap(page, ({ slip }) =>
    Arr.findFirst(
      slip.signers,
      (each) =>
        (each.due || (each.status === "Signed" && own.saves)) &&
        AbsencesRoutes.asked(each.signer) === asked,
    ),
  );

  const back = () =>
    gone
      ? router.dismissTo(AbsencesRoutes.list)
      : Navigate.back(router, AbsencesRoutes.signatures(id));

  // Another device can replace the parent's signature while a teacher draws. The key then empties the
  // field, so nobody's drawing counts under a signature it wasn't given for.
  return Option.match(Option.all({ page, signer }), {
    onNone: () => (
      <FieldPage width={slipWidth} onBack={back} scrolls>
        <View style={styles.closed}>
          {Option.exists(status, (current) => current.locked) ? (
            <Notice {...locked("Deine Fehlzeiten")} />
          ) : null}
          {Option.match(shown, {
            onNone: () => null,
            onSome: (slip) => <LargeSlip slip={slip} least={closedSlip} />,
          })}
          {gone ? (
            <AbsenceGone />
          ) : (
            <View style={styles.leave}>
              <Button small kind="secondary" label="Schließen" onPress={back} />
            </View>
          )}
        </View>
      </FieldPage>
    ),
    onSome: ({ page: shown, signer: signs }) => (
      <Signing
        key={signs.whose === "parent" ? "parent" : shown.absence.parentSignature?.id}
        accountId={accountId}
        {...shown}
        signer={signs}
        onSaving={own.setSaves}
      />
    ),
  });
}

/** The absence as it was when the device last held it, for a page that outlives it. */
export function useLastHere(absence: AbsenceBook.Stored | undefined) {
  const [last, setLast] = useState(absence);

  if (absence !== undefined && absence !== last) setLast(absence);

  return last;
}

/**
 * Whether this page is saving or has saved, so it can tell its own save from another device's. A
 * refused save clears it. It goes with the page: the browser's Forward opens a new one.
 */
export function useOwnSave() {
  const [saves, setSaves] = useState(false);

  return { saves, setSaves };
}

function Signing({
  accountId,
  today,
  notebook,
  absence,
  slip,
  signer,
  onSaving,
}: {
  readonly accountId: string;
  readonly today: CivilTime.PlainDate;
  readonly notebook: AbsencesState.Reading["notebook"];
  readonly absence: AbsenceBook.Stored;
  readonly slip: Slip;
  readonly signer: NamedSigner;
  /** Told when a save starts, and when it was refused. */
  readonly onSaving: (saves: boolean) => void;
}) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const { color } = Theme.useTheme();
  const [saved, sign] = useAtom(AbsencesState.sign(accountId), { mode: "promiseExit" });
  const running = useRunning(AbsencesState.sign(accountId));
  const drawing = useSignatureDrawing(Absence.strokesRoom(absence));
  const confirm = useConfirm();
  const haptic = useHaptics();
  const { height } = Frame.useFrame();
  const { low, large } = useSlipLines();
  const small = low || large;
  const from = useTappedLine();
  const follows = useSignsUnder(absence, signer.signer);

  const back = () => Navigate.back(router, AbsencesRoutes.signatures(absence.id));

  const letGo = usePreventRemove(!drawing.empty, ({ repeat }) => {
    void confirm.ask(discardQuestion).then((answer) => {
      if (answer !== "proceed") return;

      drawing.clear();
      repeat();
    });
  });

  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(AbsencesState.Unsaved)),
    Option.map((unsaved) => RefusalText.sentence({ _tag: unsaved.reason })),
  );

  const save = async (strokes: Signature.Strokes) => {
    const drawn = { id: Signature.Id.make(crypto.randomUUID()), strokes, signedOn: today };

    const exit = await sign({
      notebook,
      id: absence.id,
      open: isOpen,
      signer: signer.signer,
      signature: follows === undefined ? drawn : { ...drawn, follows },
    });

    if (Exit.isFailure(exit)) onSaving(false);

    if (Exit.isFailure(exit) || !isOpen()) return;

    drawing.clear();
    letGo();

    // Refused, as its absence is gone: the list has the note that keeps the drawing.
    if (Option.isNone(exit.value)) {
      router.dismissTo(AbsencesRoutes.list);

      return;
    }

    // After the last one, the stamp on the list has it.
    if (slip.signers.filter(({ status }) => status !== "Signed" && status !== "Void").length > 1)
      haptic("success");

    back();
  };

  return (
    <FieldPage width={slipWidth} onBack={back}>
      <LargeSlip
        slip={slip}
        fills
        still={!scrollsWhole}
        words={(tight, grows) => (
          <>
            <HeadRow line={(tight ? 26 : 30) * grows} style={tight ? styles.close : styles.who}>
              <SlipText
                header={2}
                heavy
                size={tight ? Tokens.type.title3.size : 24}
                scale={grows}
                line={(tight ? 26 : 30) * grows}
                color={color.paperAccent}
              >
                {SignatureText.of(signer.whose)}
              </SlipText>
            </HeadRow>
            <HeadRow line={(tight ? 20 : 26) * grows}>
              <SlipText
                size={(tight ? Tokens.type.subhead : Tokens.type.headline).size}
                scale={grows}
                line={(tight ? 20 : 26) * grows}
                color={color.paperInk}
              >
                {SignatureText.handOver(signer.whose)}
              </SlipText>
            </HeadRow>
          </>
        )}
        field={(step) => (
          <SignatureField
            drawing={drawing}
            name={signer.name}
            least={Math.max(
              leastField,
              Math.min(
                height * (large ? 0.2 : 1 / 3),
                step === 0 ? mostField : step < lastStep ? tightField : leastField,
              ),
            )}
            from={from}
          />
        )}
      />
      <View style={[styles.below, small ? styles.closeBelow : null]}>
        {Option.match(problem, {
          onNone: () => null,
          onSome: (sentence) => <FormProblem problem={sentence} />,
        })}
        <Button
          large
          block
          label="Speichern"
          disabled={drawing.empty}
          onPress={() =>
            Option.map(drawing.signature(), (strokes) => {
              if (running()) return;

              onSaving(true);
              void save(strokes);
            })
          }
        />
        {/* Beside the field at every size, as legal asks, so it never scrolls away with the words. */}
        <MostScale value={signingScale}>
          <Text variant="footnote" style={[styles.privacy, { color: color.inkSoft }]}>
            {SignatureText.privacy}
          </Text>
        </MostScale>
      </View>
      {confirm.dialog}
    </FieldPage>
  );
}

/**
 * The parent's signature that a teacher signs under: the one that was there as the field opened. So a
 * drawing never counts under a later one, which its teacher hasn't seen.
 */
export function useSignsUnder(absence: AbsenceBook.Stored, signer: Absence.Signer) {
  const [follows] = useState(signer._tag === "Parent" ? undefined : absence.parentSignature?.id);

  return follows;
}

/** Where the line stood whose pencil was tapped, as this page opened. The next one starts without. */
export function useTappedLine() {
  const [tapped, setTapped] = useAtom(AbsencesState.tappedLine);
  const [from] = useState(tapped);

  useEffect(() => setTapped(undefined), [setTapped]);

  return from;
}

const discardQuestion: Question = {
  title: "Zeichnung verwerfen?",
  paragraphs: ["Sie ist noch nicht gespeichert."],
  proceed: "Verwerfen",
};

/**
 * Points of a page's height that the field takes for sure, a third of it at most. It gives way to the words
 * above only where they need the room: first down to a signature as wide as the paper, over its line.
 */
const mostField = 240;
const tightField = 156;
const leastField = 110;

/** Points the slip is high while nobody can sign on it. */
const closedSlip = 180;

const styles = StyleSheet.create({
  closed: { gap: Tokens.space.lg },
  leave: { flexDirection: "row" },
  who: { marginTop: Tokens.space.sm },
  below: { paddingTop: Tokens.space.lg, gap: Tokens.space.md },
  close: { marginTop: Tokens.space.xs },
  closeBelow: { paddingTop: Tokens.space.md, gap: Tokens.space.sm },
  privacy: { textAlign: "center" },
});
