import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateText } from "@stu/domain-ui/calendar/DateText";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { Links } from "../../ui/Links.ts";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { AccountState } from "../account/AccountState.ts";
import { InactivityNotice } from "../device-status/InactivityNotice.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { OwnDeviceScreen } from "./OwnDeviceScreen.tsx";

const support = Links.mail("Mein Notizbuch passt nicht zu meinem Konto");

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

/**
 * A deletion for inactivity or an ended session leads to "Anmelden", a notebook without its key
 * here to "Notizbuch entsperren", a key the account doesn't know or an older one to support.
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
  const insets = useSafeAreaInsets();
  const { color } = Theme.useTheme();
  const access = AccountState.useAccess();
  const inactive = Option.getOrUndefined(useAtomValue(InactivityNotice.notice(accountId)));
  // "Anmelden" opens only for a session that ended; online, a live one pulls and ends the notice.
  const signIn = access === "ended" ? () => router.push("/anmelden") : undefined;

  const status = useAtomValue(KeysState.status(accountId));
  const unlocked = NotebookKeys.unlocked(status);
  const notHere = Option.exists(AsyncResult.value(status), (now) => now._tag === "NotHere");

  // The card step says itself what keeps it waiting.
  const cardStep = AsyncResult.value(useAtomValue(KeysState.pendingCard(accountId))).pipe(
    Option.flatten,
    Option.exists(NotebookKeys.inCardStep),
  );

  const held = Option.getOrUndefined(KeysState.useHeld(accountId));
  const mismatch = useAtomValue(KeysState.mismatch);
  // `KeyUpkeep` mounts it, so a refresh runs it again.
  const republish = useAtomRefresh(KeysState.republish(accountId));

  // A public computer chose memory. A private window had no choice: it offers no OPFS.
  const storage = AsyncResult.value(useAtomValue(StoragePersistence.state(publicComputer)));
  const privateWindow = !publicComputer && Option.contains(storage, "memory only");

  if (notHere) return <OwnDeviceScreen />;

  const notice =
    inactive !== undefined
      ? {
          // Words approved by the legal thread on 11.12.2026.
          text: inactive.passed
            ? `Dein Konto wurde am ${DateText.formal(inactive.deletion)} gelöscht, falls du es seit dem ${DateText.formal(inactive.lastDay)} auf keinem anderen Gerät benutzt hast. Deine Einträge bleiben auf diesem Gerät.`
            : `Dieses Gerät hat sich seit dem ${DateText.formal(inactive.lastDay)} nicht mehr abgeglichen. Hast du dein Konto auch auf keinem anderen Gerät benutzt, löschen wir es am ${DateText.formal(inactive.deletion)} mit deinen Einträgen auf unseren Servern. Melde dich vorher an, dann bleibt es.`,
          action: signIn === undefined ? undefined : "Anmelden",
          press: signIn === undefined ? undefined : { onPress: signIn },
        }
      : access === "ended"
        ? {
            text: "Deine Anmeldung ist abgelaufen. Deine Einträge bleiben auf diesem Gerät und gleichen sich wieder ab, sobald du dich anmeldest.",
            action: "Anmelden",
            press: { onPress: () => router.push("/anmelden") },
          }
        : Option.contains(unlocked, false) && !cardStep
          ? {
              text: "Dein Notizbuch ist gesperrt. Du entsperrst es mit deinem Passkey oder deiner Notfallkarte.",
              action: "Entsperren",
              press: { onPress: () => router.push("/notizbuch-entsperren") },
            }
          : mismatch || held === "old-epoch"
            ? {
                text: "Dein Notizbuch passt nicht zu deinem Konto. Deine neuen Einträge bleiben auf diesem Gerät. Schreib uns, dann helfen wir dir.",
                action: "Hilfe holen",
                press: Links.press(support),
              }
            : held === "keys-behind"
              ? {
                  text: "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen. Entsperre es hier noch einmal, dann kommen deine neuen Einträge an.",
                  action: "Entsperren",
                  press: { onPress: () => router.push("/notizbuch-entsperren") },
                }
              : held === "no-key-record"
                ? {
                    text: "Deine neuen Einträge warten, bis der Server deinen Schlüssel wieder hat. Dieses Gerät schickt ihn gerade.",
                    action: "Erneut senden",
                    press: { onPress: republish },
                  }
                : privateWindow
                  ? {
                      text: "Privates Fenster: Was du hier einträgst, ist weg, sobald du das Fenster schließt.",
                      action: undefined,
                      press: undefined,
                    }
                  : undefined;

  // One tree either way, so the tabs keep their state when the notice comes or goes.
  return (
    <View style={styles.screen}>
      {notice === undefined ? null : (
        // A banner landmark on the web, beside the tabs' nav and main, so its way out is found.
        <View
          role="banner"
          accessibilityLiveRegion="polite"
          style={[
            styles.notice,
            { paddingTop: insets.top + Tokens.space.md, backgroundColor: color.warningTint },
          ]}
        >
          <TopStatusBar style="auto" />
          <Text variant="subhead" style={styles.grow}>
            {notice.text}
          </Text>
          {notice.action === undefined ? null : <Link label={notice.action} {...notice.press} />}
        </View>
      )}
      {/* The notice takes the top inset, so the screens below start right under it. */}
      <SafeAreaInsetsContext.Provider value={notice === undefined ? insets : { ...insets, top: 0 }}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
    paddingBottom: Tokens.space.md,
  },
  grow: { flex: 1 },
});
