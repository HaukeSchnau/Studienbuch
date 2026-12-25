import { useAtom } from "@effect/atom-react";
import type { Crash } from "@stu/api/Crash";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SettingsSwitch } from "../../ui/SettingsRow.tsx";
import { CrashReportsState } from "./CrashReportsState.ts";

const kinds: Record<Crash.Kind, string> = {
  "js-fatal": "Absturz",
  "js-error": "Fehler",
  rejection: "Fehler im Hintergrund",
  render: "Fehler beim Anzeigen",
};

/**
 * Diagnose's switch for the crash reports, and the reports that wait on this device with
 * everything they hold, so anyone can check what would leave it.
 */
export function CrashReportsCard() {
  const [{ on, waiting }, turn] = useAtom(CrashReportsState.state);
  const { color } = Theme.useTheme();

  return (
    <Card style={styles.card}>
      <SettingsSwitch
        icon="pulse"
        tint="red"
        seed={7}
        title="Absturzberichte senden"
        detail="Ohne Fehlertexte, ohne deine Einträge und ohne Kennung deines Kontos oder Geräts"
        value={on}
        onChange={turn}
      />
      <View style={[styles.reports, { borderTopColor: color.hairline }]}>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {on
            ? waiting.length === 0
              ? "Gerade wartet kein Bericht."
              : "Diese Berichte warten auf das nächste Senden:"
            : "Aus. Es entstehen keine neuen Berichte, und die wartenden sind gelöscht."}
        </Text>
        {waiting.map((report) => (
          <Report key={JSON.stringify(report)} report={report} />
        ))}
      </View>
    </Card>
  );
}

function Report({ report }: { readonly report: Crash.Report }) {
  return (
    <View style={styles.report}>
      <Text variant="headline">{kinds[report.kind]}</Text>
      <Text variant="footnote" selectable style={styles.code}>
        {CrashReportsState.linesOf(report).join("\n")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: Tokens.space.xs, paddingVertical: Tokens.space.sm },
  reports: {
    marginHorizontal: Tokens.layout.cardPadding - Tokens.space.xs,
    marginTop: Tokens.space.xs,
    paddingVertical: Tokens.space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: Tokens.space.md,
  },
  report: { gap: Tokens.space.xxs },
  code: { fontFamily: Theme.codeFontFamily },
});
