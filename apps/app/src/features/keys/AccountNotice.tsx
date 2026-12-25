import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateText } from "@stu/core";
import { Link } from "@stu/ui/Link";
import { Tokens } from "@stu/ui/Tokens";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { ServerCall } from "../../infra/api/ServerCall.ts";
import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { Banner } from "../../ui/Banner.tsx";
import { Dates } from "../../ui/Dates.ts";
import { Links } from "../../ui/Links.ts";
import { AccountState } from "../account/AccountState.ts";
import { InactivityNotice } from "../device-status/InactivityNotice.ts";
import type { WaysIn } from "../ways-in/WaysIn.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { OwnDeviceScreen } from "./OwnDeviceScreen.tsx";

const support = Links.mail("Mein Notizbuch passt nicht zu meinem Konto");

const stopped = Links.mail("Meine neuen Einträge gleichen sich nicht ab");

/**
 * Only another device can confirm. With the day of the backup where the server knows it. Words
 * approved by the legal thread on 25.12.2026.
 */
const onTheOtherDevice = (restoredTo: Option.Option<DateTime.Utc>) => {
  const { state, used } = Option.match(restoredTo, {
    onNone: () => ({ state: "einen älteren Stand", used: "zuletzt" }),
    onSome: (at) => ({
      state: `den Stand vom ${DateText.formal(Dates.date(at))}`,
      used: "seitdem",
    }),
  });

  return `Wir mussten unseren Server auf ${state} zurücksetzen. Deine neuen Einträge warten auf diesem Gerät. Öffne Studienbuch auf dem anderen Gerät, das du ${used} benutzt hast, und bestätige dort kurz, welche Geräte dir gehören. Hast du es nicht mehr? Dann hol dir Hilfe.`;
};

/** Why the notebook hasn't opened here yet, while nobody knows whether it is locked. */
const unopenedSentence: Record<ServerCall.Why | "not-stored", string> = {
  offline: "Dein Notizbuch öffnet sich, sobald du Internet hast.",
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
const passkeyText = ({ left, again }: WaysIn.PasskeyNotice) => {
  const what = Option.match(again, {
    onNone: () => "Dein Passkey meldet dich an, öffnet dein Notizbuch aber nicht.",
    onSome: ({ name }) =>
      `Dein Notizbuch hat einen neuen Schlüssel. Dein Passkey${Option.match(name, {
        onNone: () => "",
        onSome: (called) => ` „${called}“`,
      })} öffnet es erst wieder, wenn du ihn hier einmal benutzt.`,
  });

  return Option.contains(left, "this-device")
    ? `${what} Geht dieses Gerät verloren oder kaputt, sind deine Einträge weg.`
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

  const unconfirmed = useAtomValue(WaysInState.unconfirmed(accountId));

  const confirms =
    stands === "unreviewed"
      ? "Wir mussten unseren Server auf einen älteren Stand zurücksetzen. Deine neuen Einträge warten auf diesem Gerät, bis du kurz bestätigst, welche Geräte dir gehören."
      : Option.getOrUndefined(unconfirmed)?.why;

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

  // A public computer chose memory. A private window had no choice: it offers no OPFS.
  const storage = AsyncResult.value(useAtomValue(StoragePersistence.state(publicComputer)));
  const privateWindow = !publicComputer && Option.contains(storage, "memory only");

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
            text: "Deine Anmeldung ist abgelaufen. Deine Einträge bleiben auf diesem Gerät und gleichen sich wieder ab, sobald du dich anmeldest.",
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
                    text: onTheOtherDevice(restoredTo),
                    action: <Link label="Hilfe holen" {...Links.press(support)} />,
                  }
                : stands === "mismatch" || held === "old-epoch"
                  ? {
                      text: "Dein Notizbuch passt nicht zu deinem Konto. Deine neuen Einträge bleiben auf diesem Gerät. Schreib uns, dann helfen wir dir.",
                      action: <Link label="Hilfe holen" {...Links.press(support)} />,
                    }
                  : held === "keys-behind"
                    ? {
                        text: "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen. Bis du es hier noch einmal entsperrst, bleiben deine neuen Einträge auf diesem Gerät.",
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
                              // Words approved by the legal thread on 25.12.2026.
                              text: "Eine Änderung hält deine neuen Einträge auf diesem Gerät auf. Meist hilft ein Update der App. Sichere deine Einträge bis dahin als PDF.",
                              action: <Link label="Hilfe holen" {...Links.press(stopped)} />,
                            }
                          : passkey !== undefined
                            ? {
                                text: passkeyText(passkey),
                                action: (
                                  <PasskeyActions
                                    notice={passkey}
                                    onConnect={() => router.push("/notizbuch-schluessel")}
                                    onLater={putAway}
                                  />
                                ),
                              }
                            : privateWindow
                              ? {
                                  text: "Privates Fenster: Was du hier einträgst, ist weg, sobald du das Fenster schließt.",
                                }
                              : undefined;

  return <Banner notice={notice}>{children}</Banner>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.lg },
});
