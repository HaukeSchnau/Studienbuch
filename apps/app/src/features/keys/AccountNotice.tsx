import { useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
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
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";

const support = Links.mail("Mein Notizbuch passt nicht zu meinem Konto");

/**
 * Wraps the signed-in tabs. It starts the account's engine and its notebook key, and above the tabs
 * says what keeps the account from syncing or from its notebook, with the way out: a session that
 * ended goes to "Anmelden", a notebook without its key on this device to "Notizbuch entsperren"
 * (which also says when that needs the network), a key the account doesn't know to support.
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

  const unlocked = NotebookKeys.unlocked(useAtomValue(KeysState.status(accountId)));

  const held = Option.getOrUndefined(KeysState.useHeld(accountId));
  const mismatch = useAtomValue(KeysState.mismatch);
  const republish = useAtomRefresh(KeysState.republish(accountId));

  useAtomMount(KeysState.republish(accountId));

  // A public computer chose memory. A private window had no choice: it offers no OPFS.
  const storage = AsyncResult.value(useAtomValue(StoragePersistence.state(publicComputer)));
  const privateWindow = !publicComputer && Option.contains(storage, "memory only");

  const notice =
    access === "ended"
      ? {
          text: "Deine Anmeldung ist abgelaufen. Deine Einträge bleiben auf diesem Gerät und gleichen sich wieder ab, sobald du dich anmeldest.",
          action: "Anmelden",
          press: { onPress: () => router.push("/anmelden") },
        }
      : Option.contains(unlocked, false)
        ? {
            text: "Dein Notizbuch ist gesperrt. Du entsperrst es mit deinem Passkey oder deiner Notfallkarte.",
            action: "Entsperren",
            press: { onPress: () => router.push("/notizbuch-entsperren") },
          }
        : mismatch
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
