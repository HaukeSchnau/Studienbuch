import { useAtom, useAtomValue } from "@effect/atom-react";
import type { Access } from "@stu/api/Access";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect } from "expo-router";
import { StyleSheet, View } from "react-native";

import { publicComputer } from "../../infra/device/public-computer.ts";
import { KeyRing } from "../../ui/KeyRing.tsx";
import { RouteLink } from "../../ui/navigation/RouteLink.tsx";
import { Scene, SceneBody, SceneWait, SkyText, useShort } from "../../ui/Scene.tsx";
import { SceneArt } from "../../ui/SceneArt.ts";
import { Walk } from "../../ui/Walk.ts";
import { WayArt } from "../../ui/WayArt.ts";
import { PublicComputerChoice } from "../keys/PublicComputerChoice.tsx";
import { AccessCode } from "./AccessCode.ts";
import { ProblemText, reasonOf, Sheet, SkyWay } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { Steps } from "./Steps.ts";

/**
 * "Dein Schlüssel", or "Konto anlegen" where the card comes first: an account without an email address (D97). It starts with a passkey, one prompt,
 * where the device can keep one; on a public computer or a device without passkeys it starts with
 * the Notfallkarte. Either way the card follows as the account's way back. The email sign-up
 * stays one link below.
 */
export function CreateAccountScreen() {
  // Without a redeemed code there is nothing to sign up for: the code comes first.
  return Option.match(useAtomValue(Steps.reservation), {
    onNone: () => <Redirect href="/aktivieren" />,
    onSome: (reservation) => <Choose reservation={reservation} />,
  });
}

function Choose({ reservation }: { readonly reservation: Access.Reservation }) {
  const short = useShort();
  const offDevice = useAtomValue(publicComputer);
  const here = useAtomValue(AccountState.passkeysHere);

  const [passkey, signUpWithPasskey] = useAtom(AccountState.signUpWithPasskey, {
    mode: "promiseExit",
  });

  const { gets, getsNothing } = Walk.useGetting();
  const [card, signUpWithCard] = useAtom(AccountState.signUpWithCard);

  // A passkey sign-up whose answer never came may have made the account and spent the code's use,
  // so the passkey goes on with it, at that code's school. Another sign-up, which would need
  // another use, waits.
  const lost = AccountState.useUnansweredPasskey();
  const unanswered = Option.isSome(lost);

  const school = Option.getOrElse(
    Option.map(lost, (each) => each.reservation),
    () => reservation,
  );

  // A device that can't say counts as one without passkeys: the card works everywhere.
  const withPasskey = unanswered || (!offDevice && AsyncResult.getOrElse(here, () => false));
  const asking = !unanswered && !offDevice && AsyncResult.isInitial(here);

  // A passkey that didn't work, or one the student closed, leaves the card as the way in.
  const passkeyFailed = AsyncResult.isFailure(passkey) && !unanswered;

  const reason = unanswered
    ? reasonOf(passkey)
    : Option.orElse(reasonOf(card), () => reasonOf(passkey));

  const busy = AccountState.useAttempting();

  // The step shows once the device answered, all at once, so nothing on it moves when it does.
  if (asking) return <SceneWait />;

  // On a short screen it would push the ways out below the edge.
  const hasLocker = !withPasskey && !short;

  const withCard = (
    <Button
      kind="secondary"
      label={card.waiting ? "Konto wird angelegt …" : "Notfallkarte erstellen"}
      block
      busy={card.waiting}
      disabled={busy}
      onPress={() => signUpWithCard(reservation)}
    />
  );

  return (
    <Scene
      step="account"
      walks={!hasLocker}
      title={withPasskey ? "Dein Schlüssel" : "Konto anlegen"}
      lead={withPasskey ? "Du brauchst keine E-Mail-Adresse und kein Passwort." : undefined}
      problem={
        <>
          <ProblemText reason={reason} />
          {Option.contains(reason, "reservation-refused") ? (
            <View style={styles.way}>
              <RouteLink
                label="Zugangscode eingeben"
                variant="subhead"
                href="/aktivieren"
                dismissTo
              />
            </View>
          ) : null}
          {withPasskey && passkeyFailed ? withCard : null}
        </>
      }
      action={
        withPasskey ? (
          <Button
            large
            block
            label={
              passkey.waiting
                ? "Konto wird angelegt …"
                : unanswered
                  ? "Mit neuem Passkey weiter"
                  : "Passkey anlegen"
            }
            busy={passkey.waiting}
            disabled={busy}
            onPress={() => {
              gets(WayArt.key, "card");
              void signUpWithPasskey(reservation).then((exit) =>
                Exit.isFailure(exit) ? getsNothing() : undefined,
              );
            }}
          />
        ) : (
          <Button
            large
            block
            label={card.waiting ? "Konto wird angelegt …" : "Notfallkarte erstellen"}
            busy={card.waiting}
            disabled={busy}
            onPress={() => signUpWithCard(reservation)}
          />
        )
      }
    >
      <SceneBody art={hasLocker ? SceneArt.locker : undefined}>
        <SkyText>{AccessCode.describe(school)}</SkyText>
        {withPasskey ? (
          <>
            <KeyRing />
            {/* Legal's words (25.12.2026). */}
            <SkyText style={styles.center}>
              Du öffnest ihn mit Face ID, Fingerabdruck oder Geräte-PIN. Verrate deine PIN deshalb
              niemandem.
            </SkyText>
          </>
        ) : (
          <Sheet>
            <Text>
              Für Studienbuch brauchst du keine E-Mail-Adresse. Dein Konto hängt an deiner
              Notfallkarte und, wenn du magst, an einem Passkey.
            </Text>
          </Sheet>
        )}
        {/* The passkey is on this device already, and its account goes where a passkey's goes. */}
        {unanswered ? null : (
          <>
            <PublicComputerChoice />
            <SkyWay label="Lieber mit E-Mail-Adresse" href="/konto-erstellen" />
          </>
        )}
        <SkyWay question="Schon ein Konto?" label="Anmelden" href="/anmelden" />
      </SceneBody>
    </Scene>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: "center" },
  way: { alignItems: "center" },
});
