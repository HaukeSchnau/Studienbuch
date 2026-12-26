import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Drawing } from "@stu/ui/Drawing";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ToTabs } from "../../ui/navigation/ToTabs.tsx";
import { Scene, SceneBody, useShort } from "../../ui/Scene.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { Account } from "../account/Account.ts";
import { ProblemText, reasonOf, Sheet, SkyLink } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { KeyProblemBox, keyReasonOf } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { LockedNotebook } from "./LockedNotebook.tsx";
import { NotebookKeys } from "./NotebookKeys.ts";
import { ownDevice } from "./OwnDeviceScreen.tsx";

/** "Noch verschlossen": the ways a signed-in device without the notebook's key gets it. */
export function UnlockScreen() {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => <Redirect href="/anmelden" />,
    onSome: (accountId) => <Unlock accountId={accountId} />,
  });
}

function Unlock({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const status = useAtomValue(KeysState.status(accountId));

  // "no-match" is about the card that waits here: it signed in to this account or was made on this
  // device, and may count once the notebook is open. So it is no card of another account.
  const signInProblem = Option.filter(
    useAtomValue(KeysState.signInProblem),
    (reason) => reason !== "no-match",
  );

  const [passkey, withPasskey] = useAtom(KeysState.withPasskey(accountId));
  const now = status.pipe(AsyncResult.value, Option.getOrUndefined);
  const current = now?._tag;
  const known = current !== undefined;
  const [helps, setHelps] = useHelp();

  // A device whose key the account renewed elsewhere holds one, and unlocks again here.
  const behind = Option.contains(KeysState.useHeld(accountId), "keys-behind");

  const { phase, name } = useOpening(
    accountId,
    known ? current === "Unlocked" && !behind : undefined,
  );

  if (phase === "open") return <ToTabs />;

  const opened = phase === "opening" || phase === "leaving";

  // What opens the notebook, once the server said. Without its answer both ways stay.
  const opens = now?._tag === "Locked" ? now.opens : Option.none();
  const byPasskey = Option.match(opens, { onNone: () => true, onSome: ({ passkey: any }) => any });
  const byCard = Option.match(opens, { onNone: () => true, onSome: ({ card }) => card });
  const refused = Option.orElse(keyReasonOf(passkey), () => signInProblem);
  const passkeyFailed = Option.contains(refused, "passkey-no-match");

  const missing =
    byPasskey && byCard ? "Beides nicht da?" : byCard ? "Karte nicht da?" : "Passkey nicht da?";

  return (
    <Scene
      inMain
      step="locked"
      title={behind ? "Notizbuch entsperren" : "Noch verschlossen"}
      // It names only what opens the notebook here.
      lead={
        byPasskey && byCard && !passkeyFailed
          ? "Öffne dein Notizbuch mit deinem Passkey oder deiner Notfallkarte."
          : byCard || (byPasskey && !passkeyFailed)
            ? NotebookKeys.lockedSentence(status, refused)
            : undefined
      }
      problem={
        <>
          <ProblemText reason={Option.map(reasonOf(passkey), Account.withoutPasskey("unlock"))} />
          {/* What the last try ran into takes the place of the sign-in's reason. */}
          {Option.isSome(reasonOf(passkey)) ? null : <KeyProblemBox reason={refused} />}
        </>
      }
      // Not "Abmelden": at the place of every step's button a student would press it by habit.
      action={
        <Button large block label="Zurück zur Übersicht" onPress={() => router.dismissTo("/")} />
      }
    >
      {/* The scene brings its own way back. */}
      <Stack.Screen options={{ headerShown: false }} />
      <SceneBody>
        <LockedNotebook open={opened} name={name} />
        {/* Beside the scene, as the page may slide away with it. */}
        {phase === "leaving" ? <ToTabs /> : null}
        {byPasskey || byCard ? null : (
          // The rest of `NotebookKeys.lockedSentence`, which has no room above the tabs. Words approved
          // by the legal thread on 25.12.2026.
          <Sheet>
            <Text>
              Öffne Studienbuch auf einem Gerät, auf dem dein Notizbuch noch offen ist, und erstell
              dort eine Notfallkarte. Damit entsperrst du es hier. Gibt es kein solches Gerät mehr,
              kann niemand deine Einträge öffnen, auch Studienbuch nicht. Stundenplan und Kurse
              bleiben.
            </Text>
          </Sheet>
        )}
        <View style={styles.ways}>
          {byPasskey ? (
            <Way
              label="Mit Passkey"
              art={WayArt.key}
              busy={passkey.waiting || opened}
              onPress={() => withPasskey()}
            />
          ) : null}
          {/* Always there: a card made on another device since then opens the notebook too. */}
          <Way
            label="Mit Notfallkarte"
            art={WayArt.card}
            // Not with the passkey: a try on a slow connection leaves the card as the other way.
            busy={opened}
            onPress={() => router.push("/notfallkarte")}
          />
        </View>
        {now?._tag === "Unanswered" ? (
          <Sheet>
            <Text>
              {now.why === "offline"
                ? "Zum Entsperren brauchst du einmal Internet."
                : NotebookKeys.sentence[now.why]}
            </Text>
          </Sheet>
        ) : null}
        {current === "NotHere" ? (
          <Sheet>
            <Text>{ownDevice}</Text>
          </Sheet>
        ) : null}
        {!byPasskey && !byCard ? null : helps ? (
          // Legal's words (25.12.2026).
          <Sheet>
            <Text weight="bold">{missing}</Text>
            <Text>
              Dann leg auf einem Gerät, das dein Notizbuch noch öffnet, eine neue Notfallkarte an.
              Studienbuch selbst hat keinen Schlüssel dazu.
            </Text>
          </Sheet>
        ) : (
          <View style={styles.centred}>
            <SkyLink label={missing} onPress={() => setHelps(true)} />
          </View>
        )}
        {/* Without a passkey or card the notebook stays shut, and the student needs a way out. */}
        <View style={styles.centred}>
          <SignOutButton link />
        </View>
      </SceneBody>
    </Scene>
  );
}

/** Whether what helps without a passkey and a card is unfolded. */
export function useHelp() {
  return useState(false);
}

/** How long the open notebook shows its name, in ms. */
const shows = 1100;

/**
 * How the locked notebook opens: "opening" shows its name for a moment, then the page is "leaving" for
 * the tabs. One that was "open" when the student came leaves at once.
 */
type Opening = "unknown" | "locked" | "opening" | "leaving" | "open";

/**
 * Where the notebook stands as it opens, and its name once that could be read. `unlocked` is unknown
 * until the device answered. A notebook that was open already doesn't wait.
 */
export function useOpening(accountId: string, unlocked: boolean | undefined) {
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const [phase, setPhase] = useState<Opening>("unknown");

  if (unlocked !== undefined && phase === "unknown") setPhase(unlocked ? "open" : "locked");

  if (unlocked === true && phase === "locked") setPhase("opening");

  useEffect(() => {
    if (phase !== "opening") return;

    const timer = setTimeout(() => setPhase("leaving"), shows);

    return () => clearTimeout(timer);
  }, [phase]);

  return {
    phase,
    name:
      AsyncResult.isSuccess(reading) && reading.value._tag === "Ready"
        ? reading.value.snapshot.profile.displayName
        : undefined,
  };
}

/** One of the two things that open the notebook, on white. */
function Way({
  label,
  art,
  busy,
  onPress,
}: {
  readonly label: string;
  readonly art: string;
  readonly busy: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Press
      gives="cell"
      accessibilityRole="button"
      aria-busy={busy}
      disabled={busy}
      onPress={onPress}
      style={[styles.way, busy ? styles.busy : null]}
    >
      <Drawing xml={art} size={useShort() ? 54 : 70} />
      <Text variant="sky" style={styles.wayLabel}>
        {label}
      </Text>
    </Press>
  );
}

const styles = StyleSheet.create({
  ways: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.md },
  way: {
    flexGrow: 1,
    // Two in a row at 320 points too, where the longer label takes two lines.
    flexBasis: 120,
    alignItems: "center",
    paddingVertical: Tokens.space.sm,
    paddingHorizontal: Tokens.space.xs,
    borderRadius: 22,
    backgroundColor: "#FFFFFF",
    cursor: "pointer",
  },
  wayLabel: { color: Tokens.color.light.ink, textAlign: "center" },
  busy: { opacity: 0.6 },
  centred: { alignItems: "center" },
});
