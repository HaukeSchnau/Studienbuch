import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateText } from "@stu/core";
import { Link } from "@stu/ui/Link";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { ServerCall } from "../../infra/api/ServerCall.ts";
import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { Banner } from "../../ui/Banner.tsx";
import { Links } from "../../ui/Links.ts";
import { AccountState } from "../account/AccountState.ts";
import { InactivityNotice } from "../device-status/InactivityNotice.ts";
import { Kept } from "../device-status/Kept.ts";
import type { WaysIn } from "../ways-in/WaysIn.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";
import { help } from "./KeyStop.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { OwnDeviceScreen } from "./OwnDeviceScreen.tsx";

const stopped = Links.mail("Meine neuen Einträge gleichen sich nicht ab");

/** Why the notebook hasn't opened here yet, while nobody knows whether it is locked. */
const unopenedSentence: Record<ServerCall.Why | "not-stored", string> = {
  offline: "Dein Notizbuch ist hier noch nicht offen. Dafür brauchst du einmal Internet.",
  busy: "Unser Server hat gerade sehr viel zu tun, deshalb ist dein Notizbuch noch nicht offen. Es ist nichts verloren.",
  "server-error":
    "Beim Server ist gerade etwas schiefgelaufen, deshalb ist dein Notizbuch noch nicht offen. Es ist nichts verloren.",
  "not-stored":
    "Dieses Gerät konnte den Schlüssel zu deinem Notizbuch gerade nicht speichern oder lesen.",
};

/**
 * Wraps the signed-in tabs, starts the account's engine and notebook key, and says above them what
 * threatens or blocks the account, with the way out (`Notice`). A notebook that can't start here
 * shows `OwnDeviceScreen` instead of the tabs.
 */
export function AccountNotice({ children }: { readonly children: ReactNode }) {
  const signed = useAtomValue(AccountState.current).pipe(AsyncResult.value, Option.flatten);

  return Option.match(signed, {
    onNone: () => children,
    onSome: ({ accountId, publicComputer }) => (
      <Notice accountId={accountId} publicComputer={publicComputer}>
        {children}
      </Notice>
    ),
  });
}

/** Words approved by the legal thread on 25.12.2026. */
const passkeyText = ({ left, again }: WaysIn.PasskeyNotice, risk: StoragePersistence.Risk) => {
  const what = Option.match(again, {
    onNone: () => "Dein Passkey meldet dich an, öffnet dein Notizbuch aber nicht.",
    onSome: ({ name }) =>
      `Dein Notizbuch hat einen neuen Schlüssel. Dein Passkey${Option.match(name, {
        onNone: () => "",
        onSome: (called) => ` „${called}“`,
      })} öffnet es erst wieder, wenn du ihn hier einmal benutzt.`,
  });

  return Option.contains(left, "this-device")
    ? `${what} ${NotebookKeys.lossHere(risk, "dieses Gerät")}`
    : what;
};

/** The way to the passkey's row, and "Später" where another way opens the notebook meanwhile. */
function PasskeyActions({
  notice: { left, again },
  onConnect,
  onLater,
}: {
  readonly notice: WaysIn.PasskeyNotice;
  readonly onConnect: () => void;
  readonly onLater: (key: string) => void;
}) {
  const connect = (
    <Link
      label={Option.isSome(again) ? "Passkey verbinden" : "Notizbuch absichern"}
      onPress={onConnect}
    />
  );

  return Option.match(Option.isSome(left) ? Option.none() : again, {
    onNone: () => connect,
    onSome: ({ key }) => (
      <View style={styles.actions}>
        {connect}
        <Link label="Später" onPress={() => onLater(key)} />
      </View>
    ),
  });
}

/**
 * A deletion for inactivity or an ended session leads to "Anmelden", a notebook without its key
 * here to "Notizbuch entsperren", a renewal that waits for the student's review to the list (before
 * the older notebook key it leaves), a key the account doesn't know, an older one or a change this
 * build can't run to support.
 */
function Notice({
  accountId,
  publicComputer,
  children,
}: {
  readonly accountId: string;
  readonly publicComputer: boolean;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  const access = AccountState.useAccess();
  const inactive = Option.getOrUndefined(useAtomValue(InactivityNotice.notice(accountId)));
  // "Anmelden" opens only for a session that ended; online, a live one pulls and ends the notice.
  const signIn = access === "ended" ? () => router.push("/anmelden") : undefined;

  const status = useAtomValue(KeysState.status(accountId));
  const refused = useAtomValue(KeysState.signInProblem);
  const unopened = NotebookKeys.unopened(status);
  const retry = KeysState.useRetryStatus(accountId);
  const slow = Option.contains(AsyncResult.value(useAtomValue(KeysState.slow(accountId))), true);

  // The first try says so once it takes a while, and one the student asked for at once.
  const opening =
    status.waiting && (Option.isNone(AsyncResult.value(status)) ? slow : Option.isSome(unopened));

  const notHere = Option.exists(AsyncResult.value(status), (now) => now._tag === "NotHere");

  // The card step says itself what keeps it waiting.
  const cardStep = AsyncResult.value(useAtomValue(KeysState.pendingCard(accountId))).pipe(
    Option.flatten,
    Option.exists(NotebookKeys.inCardStep),
  );

  const held = Option.getOrUndefined(KeysState.useHeld(accountId));
  const stands = useAtomValue(KeysState.stands);
  const risk = KeysState.useRisk();

  const unconfirmed = useAtomValue(WaysInState.unconfirmed(accountId));

  const restoredTo = Option.flatten(
    AsyncResult.value(useAtomValue(KeysState.restoredTo(accountId))),
  );

  const entryWaits = Option.contains(
    AsyncResult.value(useAtomValue(KeysState.entryWaits(accountId))),
    true,
  );

  const passkey = Option.getOrUndefined(useAtomValue(WaysInState.passkeyNotice(accountId)));
  const putAway = WaysInState.usePutAway(accountId);
  // `KeyUpkeep` mounts it, so a refresh runs it again.
  const republish = useAtomRefresh(KeysState.republish(accountId));

  const storage = AsyncResult.value(useAtomValue(StoragePersistence.state(publicComputer)));
  const kept = Kept.place(publicComputer, storage);

  const confirms =
    stands === "unreviewed" ? Kept.unreviewed(kept) : Option.getOrUndefined(unconfirmed)?.why;

  if (notHere) return <OwnDeviceScreen />;

  const opensLater = opening
    ? { text: "Dein Notizbuch wird geöffnet. Das dauert gerade etwas länger.", quiet: true }
    : Option.getOrUndefined(
        Option.map(unopened, (why) => ({
          text: unopenedSentence[why],
          // Back online it tries again by itself (`KeysState.status`), but one lost request on a
          // connection that lasts needs the student.
          action: <Link label="Noch einmal versuchen" onPress={retry} />,
        })),
      );

  const notice =
    inactive !== undefined
      ? {
          // Words approved by the legal thread on 11.12.2026.
          text: inactive.passed
            ? `Dein Konto wurde am ${DateText.formal(inactive.deletion)} gelöscht, falls du es seit dem ${DateText.formal(inactive.lastDay)} auf keinem anderen Gerät benutzt hast. Deine Einträge bleiben auf diesem Gerät.`
            : `Dieses Gerät hat sich seit dem ${DateText.formal(inactive.lastDay)} nicht mehr abgeglichen. Hast du dein Konto auch auf keinem anderen Gerät benutzt, löschen wir es am ${DateText.formal(inactive.deletion)} mit deinen Einträgen auf unseren Servern. Melde dich vorher an, dann bleibt es.`,
          action: signIn === undefined ? undefined : <Link label="Anmelden" onPress={signIn} />,
        }
      : access === "ended"
        ? {
            text: Kept.signedOut(kept),
            action: <Link label="Anmelden" onPress={() => router.push("/anmelden")} />,
          }
        : opensLater !== undefined && !cardStep
          ? opensLater
          : NotebookKeys.locked(status) && !cardStep
            ? {
                text: NotebookKeys.lockedSentence(status, refused),
                action: (
                  <Link label="Entsperren" onPress={() => router.push("/notizbuch-entsperren")} />
                ),
              }
            : confirms !== undefined
              ? {
                  text: confirms,
                  action: (
                    <Link
                      label="Kurz bestätigen"
                      onPress={() => router.push("/notizbuch-schluessel")}
                    />
                  ),
                }
              : entryWaits
                ? {
                    text: Kept.onTheOtherDevice(restoredTo, kept),
                    action: <Link label="Hilfe holen" {...Links.press(help)} />,
                  }
                : stands === "mismatch" || held === "old-epoch"
                  ? {
                      text: Kept.notTheAccounts(kept),
                      action: <Link label="Hilfe holen" {...Links.press(help)} />,
                    }
                  : held === "keys-behind"
                    ? {
                        text: Kept.keyBehind(kept),
                        action: (
                          <Link
                            label="Entsperren"
                            onPress={() => router.push("/notizbuch-entsperren")}
                          />
                        ),
                      }
                    : held === "no-key-record"
                      ? {
                          text: "Deine neuen Einträge warten, bis der Server deinen Schlüssel wieder hat. Dieses Gerät schickt ihn gerade.",
                          action: <Link label="Erneut senden" onPress={republish} />,
                        }
                      : stands === "card-dropped"
                        ? {
                            // Words approved by the legal thread on 25.12.2026.
                            text: "Wir mussten unseren Server auf einen älteren Stand zurücksetzen. Deine letzte Notfallkarte gilt deshalb nicht mehr, und eine ältere, die du ersetzt hattest, kann wieder gelten. Erstell dir jetzt eine neue. Danach gilt nur noch die.",
                            action: (
                              <Link
                                label="Neue Notfallkarte"
                                onPress={() => router.push("/notizbuch-schluessel")}
                              />
                            ),
                          }
                        : held === "no-verdict"
                          ? {
                              text: Kept.stuck(kept),
                              action: <Link label="Hilfe holen" {...Links.press(stopped)} />,
                            }
                          : passkey !== undefined
                            ? {
                                text: passkeyText(passkey, risk),
                                action: (
                                  <PasskeyActions
                                    notice={passkey}
                                    onConnect={() => router.push("/notizbuch-schluessel")}
                                    onLater={putAway}
                                  />
                                ),
                              }
                            : kept === "private window"
                              ? {
                                  text: NotebookKeys.privateWindow,
                                }
                              : undefined;

  return <Banner notice={notice}>{children}</Banner>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.lg },
});
