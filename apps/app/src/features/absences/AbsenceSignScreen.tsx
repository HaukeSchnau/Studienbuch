import { useAtom, useAtomValue } from "@effect/atom-react";
import { type CivilTime, Signature } from "@stu/core";
import { AbsenceFacts } from "@stu/domain-ui/absence/AbsenceFacts";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { SignatureForm } from "@stu/domain-ui/signature/SignatureForm";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { useSignatureDrawing } from "@stu/domain-ui/signature/useSignatureDrawing";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useNavigation, usePreventRemove, useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * The page the next signer of an absence signs on: what they sign, and the field. Saving leads back
 * to the absence's signatures, so the student has the device again before the next person signs.
 */
export function AbsenceSignScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSign accountId={accountId} id={id} />,
  });
}

function AccountSign({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const status = useAtomValue(AbsencesState.screen(accountId));

  const page = Option.flatMap(status, ({ today, readable, reading }) =>
    Option.flatMap(readable ? reading : Option.none(), (held) =>
      Option.gen(function* () {
        const absence = yield* Option.fromNullishOr(held.absences.find((each) => each.id === id));
        const { signers } = AbsenceBook.line(absence, held);
        const next = signers.find((each) => each.status !== "Signed");

        return { today, held, absence, signer: (yield* Option.fromNullishOr(next)).signer };
      }),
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
      {Option.match(page, {
        onNone: () => (
          <View style={styles.about}>
            {Option.exists(status, (current) => current.locked) ? (
              <Notice {...locked("Deine Fehlzeiten")} />
            ) : null}
            <Button
              small
              kind="secondary"
              label="Schließen"
              onPress={() => Navigate.back(router, AbsencesRoutes.signatures(id))}
            />
          </View>
        ),
        // Another device's signature can change who is next while someone draws here. The key
        // drops the drawing then, so it never ends up as another person's.
        onSome: (shown) => <Signing key={shown.signer} accountId={accountId} {...shown} />,
      })}
    </View>
  );
}

function Signing({
  accountId,
  today,
  held,
  absence,
  signer,
}: {
  readonly accountId: string;
  readonly today: CivilTime.PlainDate;
  readonly held: AbsencesState.Reading;
  readonly absence: AbsenceBook.Stored;
  readonly signer: Signature.Signer;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const { color } = Theme.useTheme();
  const [saved, sign] = useAtom(AbsencesState.sign(accountId), { mode: "promiseExit" });
  const drawing = useSignatureDrawing();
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
      notebook: held.notebook,
      id: absence.id,
      signer,
      // A teacher signs under the parent's signature.
      signature:
        signer === "teacher" && parent !== undefined ? { ...drawn, follows: parent.id } : drawn,
    });

    if (Exit.isFailure(exit) || !navigation.isFocused()) return;

    drawing.clear();
    letGo();
    back();
  };

  return (
    <>
      {/* Only the text scrolls. Android's scroll view takes a fast stroke that starts in it
          before JavaScript can keep it, so the field lies outside. */}
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the page has no header or tab bar to scroll under. */}
      <ScrollView style={styles.text} contentContainerStyle={styles.about}>
        <View>
          <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
            {SignatureText.of(signer)}
          </Text>
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {SignatureText.handOver(signer)}
          </Text>
        </View>
        <Card padded>
          <AbsenceFacts absence={AbsenceBook.line(absence, held)} today={today} />
        </Card>
      </ScrollView>
      <View style={styles.form}>
        <SignatureForm
          drawing={drawing}
          problem={Option.getOrUndefined(problem)}
          onSave={(strokes) => {
            if (!saved.waiting) void save(strokes);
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
