import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { ProblemBox, Sheet, SkyLink } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeyProblemBox, keyReasonOf, keyReasonOfExit } from "../keys/KeysUi.tsx";
import { useEndsWithPage } from "../../ui/useEndsWithPage.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { CardFront } from "../keys/TurningCard.tsx";
import { WithoutCard } from "../keys/WithoutCard.ts";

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
 * declined only with "Ich riskiere den Verlust", which a browser that deletes the notebook by itself
 * doesn't offer (`WithoutCard.needsCard`). A new card shows on the gate's card step
 * (`SaveCardScreen`), which survives a restart until the student saved it.
 */
export function CardStep({ accountId, summary, onPassed }: CardStepProps) {
  const step = useCardStep();

  const needed = WithoutCard.needsCard(
    KeysState.useRisk(),
    AsyncResult.value(summary),
    useAtomValue(KeysState.cardWaits(accountId)),
  );

  return step.declining && Option.isNone(needed) ? (
    <Decline
      left={leftWith(summary)}
      onBack={() => step.setDeclining(false)}
      onDecline={() => onPassed("declined")}
    />
  ) : (
    <Offer
      accountId={accountId}
      summary={summary}
      needed={needed}
      step={step}
      onMade={() => onPassed("made")}
    />
  );
}

function Offer({
  accountId,
  summary,
  needed,
  step,
  onMade,
}: Omit<CardStepProps, "onPassed"> & {
  /** Why there is no way past the card here, if there is none. */
  readonly needed: Option.Option<string>;
  readonly step: ReturnType<typeof useCardStep>;
  readonly onMade: () => void;
}) {
  const [created, create] = useAtom(KeysState.createFirstCard(accountId), {
    mode: "promiseExit",
  });

  useEndsWithPage(KeysState.createFirstCard(accountId));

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
    <Scene
      step="card"
      title="Deine Notfallkarte"
      corner={<SignOutButton link />}
      lead="Handy weg? Mit ihr kommst du wieder an deine Einträge."
      problem={
        step.confirming ? undefined : unknown && Option.isNone(problem) ? (
          // A failure without a reason of ours still says something.
          <ProblemBox>Das hat nicht geklappt. Versuch es noch einmal.</ProblemBox>
        ) : (
          <KeyProblemBox reason={problem} />
        )
      }
      action={
        step.confirming ? undefined : (
          <Button
            large
            block
            label={unknown ? "Noch einmal versuchen" : "Notfallkarte erstellen"}
            busy={unknown ? summary.waiting : created.waiting}
            onPress={unknown ? retry : () => void make()}
          />
        )
      }
    >
      <SceneBody>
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
            {/* An account that has no card yet signs in without one. */}
            <CardFront opens="notebook" />
            <Sheet>
              <Text>
                Deine Hausaufgaben und alles, was du einträgst, sind verschlüsselt. Den Schlüssel
                haben nur deine Geräte, Studienbuch selbst nicht. Mit der Notfallkarte kommst du an
                dein Notizbuch, auch wenn dieses Gerät weg ist.
              </Text>
            </Sheet>
          </>
        )}
        {Option.match(needed, {
          onNone: () => (
            <View style={styles.center}>
              {/* A card under way shows next, so declining waits for it. */}
              <SkyLink
                label="Ich riskiere den Verlust"
                disabled={created.waiting}
                onPress={() => step.setDeclining(true)}
              />
            </View>
          ),
          onSome: (why) => (
            <Sheet>
              <Text variant="subhead">{why}</Text>
            </Sheet>
          ),
        })}
      </SceneBody>
    </Scene>
  );
}

const leftWith = (
  summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>,
): WithoutCard.Left =>
  Option.match(AsyncResult.value(summary), {
    onNone: () => "unknown",
    onSome: (held) => (NotebookKeys.opensWithPasskey(held) ? "passkey" : "this-device"),
  });

function Decline({
  left,
  onBack,
  onDecline,
}: {
  readonly left: WithoutCard.Left;
  readonly onBack: () => void;
  readonly onDecline: () => void;
}) {
  return (
    <Scene
      step="card"
      title="Ohne Notfallkarte weiter?"
      corner={<SignOutButton link />}
      action={
        <>
          <Button large block label="Notfallkarte sichern" onPress={onBack} />
          <View style={styles.center}>
            <Link tone="danger" label="Ich riskiere den Verlust" onPress={onDecline} />
          </View>
        </>
      }
    >
      <SceneBody>
        <Sheet>
          <Text>{WithoutCard.risk(left, NotebookKeys.lossHere(KeysState.useRisk()))}</Text>
          <Text variant="subhead">
            Eine Notfallkarte erstellst du auch später im Profil unter „Geräte und Schlüssel“.
          </Text>
        </Sheet>
      </SceneBody>
    </Scene>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center" },
});
