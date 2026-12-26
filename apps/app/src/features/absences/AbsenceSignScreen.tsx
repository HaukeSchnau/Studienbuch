import { useAtom, useAtomValue } from "@effect/atom-react";
import { Absence, type CivilTime, Signature } from "@stu/core";
import {
  AbsenceFacts,
  type AbsenceLine,
  type SignerLine,
} from "@stu/domain-ui/absence/AbsenceFacts";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { SignatureForm } from "@stu/domain-ui/signature/SignatureForm";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { useSignatureDrawing } from "@stu/domain-ui/signature/useSignatureDrawing";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Arr from "effect/Array";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, usePreventRemove, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { FieldPage } from "../../ui/FieldPage.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useClearTop } from "../../ui/useClearTop.ts";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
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
    onSome: (accountId) => <AccountSign accountId={accountId} id={id} asked={wer} />,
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
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const top = useClearTop();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const own = useOwnSave();

  const page = Option.flatMap(status, ({ today, readable, reading }) =>
    Option.flatMap(readable ? reading : Option.none(), (held) =>
      Option.map(Option.fromNullishOr(held.absences.find((each) => each.id === id)), (absence) => ({
        today,
        notebook: held.notebook,
        absence,
        line: AbsenceBook.line(absence, held),
      })),
    ),
  );

  // Nobody signs here once another device has their signature, or removed the parent's before a
  // teacher's. After a save on this page, the field stays until the page has closed.
  const signer = Option.flatMap(page, ({ line }) =>
    Arr.findFirst(
      line.signers,
      (each) =>
        (each.due || (each.status === "Signed" && own.saves)) &&
        AbsencesRoutes.asked(each.signer) === asked,
    ),
  );

  return (
    <View
      style={[
        styles.page,
        { paddingTop: top, paddingBottom: insets.bottom, backgroundColor: color.canvas },
      ]}
    >
      <TopStatusBar style="auto" />
      {Option.match(Option.all({ page, signer }), {
        onNone: () => (
          <FieldPage>
            {Option.exists(status, (current) => current.locked) ? (
              <Notice {...locked("Deine Fehlzeiten")} />
            ) : null}
            {Option.match(page, {
              onNone: () => null,
              onSome: ({ line, today }) => (
                <Card padded>
                  <AbsenceFacts absence={line} today={today} />
                </Card>
              ),
            })}
            <Button
              small
              kind="secondary"
              label="Schließen"
              onPress={() => Navigate.back(router, AbsencesRoutes.signatures(id))}
            />
          </FieldPage>
        ),
        // Another device can replace the parent's signature while a teacher draws. The key then
        // empties the field, so nobody's drawing counts under a signature it wasn't given for.
        onSome: ({ page: shown, signer: signs }) => (
          <Signing
            key={signs.whose === "parent" ? "parent" : shown.absence.parentSignature?.id}
            accountId={accountId}
            {...shown}
            signer={signs}
            onSaving={own.setSaves}
          />
        ),
      })}
    </View>
  );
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
  line,
  signer: { signer, whose },
  onSaving,
}: {
  readonly accountId: string;
  readonly today: CivilTime.PlainDate;
  readonly notebook: AbsencesState.Reading["notebook"];
  readonly absence: AbsenceBook.Stored;
  readonly line: AbsenceLine;
  readonly signer: SignerLine;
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
    const parent = absence.parentSignature;

    const exit = await sign({
      notebook,
      id: absence.id,
      open: isOpen,
      signer,
      // A teacher signs under the parent's signature.
      signature:
        signer._tag !== "Parent" && parent !== undefined ? { ...drawn, follows: parent.id } : drawn,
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
    if (line.signers.filter(({ status }) => status !== "Signed" && status !== "Void").length > 1)
      haptic("success");

    back();
  };

  return (
    <>
      <FieldPage
        ratio={Signature.box.width / Signature.box.height}
        field={
          <SignatureForm
            drawing={drawing}
            problem={Option.getOrUndefined(problem)}
            onSave={(strokes) => {
              if (running()) return;

              onSaving(true);
              void save(strokes);
            }}
            onBack={back}
          />
        }
      >
        <View>
          <Heading variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
            {SignatureText.of(whose)}
          </Heading>
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {SignatureText.handOver(whose)}
          </Text>
        </View>
        <Card padded>
          <AbsenceFacts absence={line} today={today} />
        </Card>
      </FieldPage>
      {confirm.dialog}
    </>
  );
}

const discardQuestion: Question = {
  title: "Zeichnung verwerfen?",
  paragraphs: ["Sie ist noch nicht gespeichert."],
  proceed: "Verwerfen",
};

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: "center" },
});
