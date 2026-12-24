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
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Arr from "effect/Array";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useNavigation, usePreventRemove, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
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
  const { id, kurs } = useLocalSearchParams<{ id: string; kurs?: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSign accountId={accountId} id={id} courseId={kurs} />,
  });
}

function AccountSign({
  accountId,
  id,
  courseId,
}: {
  readonly accountId: string;
  readonly id: string;
  /** The course whose teacher signs, or none for the parent. */
  readonly courseId: string | undefined;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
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
        (each.signer._tag === "Parent"
          ? courseId === undefined
          : each.signer.courseId === courseId),
    ),
  );

  return (
    <View
      style={[
        styles.page,
        { paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: color.canvas },
      ]}
    >
      <TopStatusBar style="auto" />
      {Option.match(Option.all({ page, signer }), {
        onNone: () => (
          <Words>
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
          </Words>
        ),
        // Another device can replace the parent's signature while a teacher draws. The key then
        // empties the field, so nobody's drawing counts under a signature it wasn't given for.
        onSome: ({ page: shown, signer: signs }) => (
          <Signing
            key={courseId === undefined ? "parent" : shown.absence.parentSignature?.id}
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

/**
 * The page's words, which scroll at large text. The field stays outside: Android's scroll view
 * takes a fast stroke that starts in it before JavaScript can keep it.
 */
function Words({ children }: { readonly children: ReactNode }) {
  return (
    // oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the page has no header or tab bar to scroll under.
    <ScrollView style={styles.text} contentContainerStyle={styles.about}>
      {children}
    </ScrollView>
  );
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
  const navigation = useNavigation();
  const { color } = Theme.useTheme();
  const [saved, sign] = useAtom(AbsencesState.sign(accountId), { mode: "promiseExit" });
  const running = useRunning(AbsencesState.sign(accountId));
  const drawing = useSignatureDrawing(Absence.strokesRoom(absence));
  const confirm = useConfirm();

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
      signer,
      // A teacher signs under the parent's signature.
      signature:
        signer._tag === "Teacher" && parent !== undefined
          ? { ...drawn, follows: parent.id }
          : drawn,
    });

    if (Exit.isFailure(exit)) onSaving(false);

    if (Exit.isFailure(exit) || !navigation.isFocused()) return;

    drawing.clear();
    letGo();
    back();
  };

  return (
    <>
      <Words>
        <View>
          <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
            {SignatureText.of(whose)}
          </Text>
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {SignatureText.handOver(whose)}
          </Text>
        </View>
        <Card padded>
          <AbsenceFacts absence={line} today={today} />
        </Card>
      </Words>
      <View style={styles.form}>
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
      </View>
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
  text: { flexGrow: 0, flexShrink: 1, width: "100%", maxWidth: Tokens.layout.contentMaxWidth },
  about: { padding: Tokens.layout.gutter, gap: Tokens.space.lg },
  form: {
    width: "100%",
    maxWidth: Tokens.layout.contentMaxWidth,
    paddingHorizontal: Tokens.layout.gutter,
    paddingBottom: Tokens.space.lg,
  },
});
