import { useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet } from "react-native";

import { RoutePress } from "../../ui/navigation/RouteLink.tsx";
import { WaysInState } from "../ways-in/WaysInState.ts";

// Words approved by the legal thread on 25.12.2026.
const sentence = "Dein Browser kann deine Einträge von selbst löschen.";

/**
 * The Übersicht's line for a student whose notebook only this browser opens (`WaysInState.browserWarns`),
 * who skipped the Notfallkarte before `WithoutCard.needsCard` asked for it. The page it leads to says
 * when that happens. Nobody can put it away: a card or a passkey that opens the notebook ends it.
 */
export function BrowserWarning({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();

  if (!useAtomValue(WaysInState.browserWarns(accountId))) return null;

  return (
    <RoutePress
      href="/notizbuch-schluessel"
      dismissTo={false}
      accessibilityLabel={`${sentence} Absichern`}
      style={styles.line}
    >
      <StatusSticker status="attention" size={18} />
      <Text variant="footnote" weight="bold" style={[styles.words, { color: color.warning }]}>
        {`${sentence} `}
        <Text variant="footnote" weight="bold" style={{ color: color.action }}>
          Absichern
        </Text>
      </Text>
    </RoutePress>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.sm,
    minHeight: Tokens.layout.minTarget,
  },
  words: { flex: 1 },
});
