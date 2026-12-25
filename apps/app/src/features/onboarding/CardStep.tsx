import { useAtom, useAtomRefresh } from "@effect/atom-react";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Form, Lead, ProblemBox } from "../account/AccountForm.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeyProblemBox, keyReasonOf, keyReasonOfExit } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";

export interface CardStepProps {
  readonly accountId: string;
  /** What the server holds, which says what declining leaves; a failure says why it can't. */
  readonly summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>;
  /** The student passed the step: declined it, or made a card, which the gate shows next. */
  readonly onPassed: (how: "declined" | "made") => void;
}

/**
 * Where the Notfallkarte step is: the offer, or the question before the student declines, and
 * whether a new card waits for a fresh sign-in.
 */
export function useCardStep() {
  const [declining, setDeclining] = useState(false);
  const [confirming, setConfirming] = useState(false);

  return { declining, setDeclining, confirming, setConfirming };
}

/**
 * "Deine Notfallkarte" in the first start (D39): offered to every account that has none, and
 * declined only with "Ich riskiere den Verlust". A new card shows on the gate's card step
 * (`SaveCardScreen`), which survives a restart until the student saved it.
 */
export function CardStep({ accountId, summary, onPassed }: CardStepProps) {
  const step = useCardStep();

  return step.declining ? (
    <Decline
      left={leftWith(summary)}
      onBack={() => step.setDeclining(false)}
      onDecline={() => onPassed("declined")}
    />
  ) : (
    <Offer accountId={accountId} summary={summary} step={step} onMade={() => onPassed("made")} />
  );
}

function Offer({
  accountId,
  summary,
  step,
  onMade,
}: Omit<CardStepProps, "onPassed"> & {
  readonly step: ReturnType<typeof useCardStep>;
  readonly onMade: () => void;
}) {
  const [created, create] = useAtom(KeysState.createFirstCard(accountId), {
    mode: "promiseExit",
  });

  const retry = useAtomRefresh(KeysState.summary(accountId));
  const unknown = AsyncResult.isFailure(summary);

  const make = async () => {
    const exit = await create();

    if (Exit.isSuccess(exit) && Option.isSome(exit.value)) onMade();

    if (Option.contains(keyReasonOfExit(exit), "not-fresh")) step.setConfirming(true);
  };

  const problem = unknown
    ? keyReasonOf(summary)
    : Option.filter(keyReasonOf(created), (reason) => reason !== "not-fresh");

  return (
    <>
      <AuthHeading>Deine Notfallkarte</AuthHeading>
      <Lead>
        Deine Hausaufgaben und alles, was du einträgst, sind verschlüsselt. Den Schlüssel haben nur
        deine Geräte, Studienbuch selbst nicht. Mit der Notfallkarte kommst du an dein Notizbuch,
        auch wenn dieses Gerät weg ist.
      </Lead>
      <Form>
        {step.confirming ? (
          <ConfirmSignIn
            accountId={accountId}
            purpose="adds"
            why="Für deine Notfallkarte meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät heimlich einen Weg in dein Notizbuch anlegen."
            // Pressed again after, so a confirmation landing after a decline makes nothing.
            onConfirmed={() => step.setConfirming(false)}
          />
        ) : (
          <>
            {/* A failure without a reason of ours still says something. */}
            {unknown && Option.isNone(problem) ? (
              <ProblemBox>Das hat nicht geklappt. Versuch es noch einmal.</ProblemBox>
            ) : (
              <KeyProblemBox reason={problem} />
            )}
            <Button
              kind="action"
              label={unknown ? "Noch einmal versuchen" : "Notfallkarte erstellen"}
              block
              busy={unknown ? summary.waiting : created.waiting}
              onPress={unknown ? retry : () => void make()}
            />
          </>
        )}
      </Form>
      <View style={styles.center}>
        {/* A card under way shows next, so declining waits for it. */}
        <Link
          label="Ich riskiere den Verlust"
          variant="subhead"
          disabled={created.waiting}
          onPress={() => step.setDeclining(true)}
        />
      </View>
    </>
  );
}

/** What the student keeps without a card, as the server last said. */
type Left = "this-device" | "passkey" | "unknown";

const leftWith = (summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>): Left =>
  Option.match(AsyncResult.value(summary), {
    onNone: () => "unknown",
    onSome: (held) => (NotebookKeys.opensWithPasskey(held) ? "passkey" : "this-device"),
  });

const risk: Record<Left, string> = {
  "this-device":
    "Dann hängt dein Notizbuch an diesem Gerät. Geht es verloren oder kaputt, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht. Stundenplan und Kurse kommen zurück, deine Einträge nicht.",
  passkey:
    "Dann ist dein Passkey dein einziger Weg zurück. Verlierst du ihn oder das Konto, in dem er liegt, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht.",
  unknown:
    "Dann kommst du nur mit diesem Gerät oder einem Passkey wieder an dein Notizbuch. Gehen beide verloren, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht.",
};

function Decline({
  left,
  onBack,
  onDecline,
}: {
  readonly left: Left;
  readonly onBack: () => void;
  readonly onDecline: () => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <>
      <AuthHeading>Ohne Notfallkarte weiter?</AuthHeading>
      <Lead>{risk[left]}</Lead>
      <Form>
        <Button kind="action" label="Notfallkarte sichern" block onPress={onBack} />
        <Button kind="danger" label="Ich riskiere den Verlust" block onPress={onDecline} />
        <Text variant="subhead" style={[styles.centerText, { color: color.inkSoft }]}>
          Eine Notfallkarte erstellst du auch später im Profil unter „Geräte und Schlüssel“.
        </Text>
      </Form>
    </>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", marginTop: Tokens.space.lg },
  centerText: { textAlign: "center" },
});
