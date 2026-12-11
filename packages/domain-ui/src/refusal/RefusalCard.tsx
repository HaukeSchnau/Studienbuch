import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { RefusalText } from "./RefusalText.ts";

export interface RefusalCardProps {
  /** What the change was, such as "Abgehakt: Vocabulary Unit 4 lernen". */
  readonly change: string;
  /** Why it was refused, or why a retry was refused again. Its tag picks the sentence. */
  readonly reason: { readonly _tag: string };
  /** Runs the change again from its stored arguments. Absent when a retry can't work. */
  readonly onRetry?: (() => void) | undefined;
  /** A retry was refused again, so `reason` is that retry's. */
  readonly retryFailed?: boolean | undefined;
  /** Text the student typed that the change can't bring back, shown so they can copy it. */
  readonly kept?: string | undefined;
  readonly onDismiss: () => void;
  /** False while the card's screen is behind another one, which reads the same refusal out. */
  readonly announce: boolean;
}

/**
 * A change that was refused. Its effect has already left the screen, so this card keeps it, with
 * the reason, until the student tries again or lets it go (sync.md, "Refusals stay visible").
 */
export function RefusalCard({
  change,
  reason,
  onRetry,
  retryFailed = false,
  kept,
  onDismiss,
  announce,
}: RefusalCardProps) {
  const { color } = Theme.useTheme();
  const sentence = RefusalText.sentence(reason);
  const again = retryFailed ? ` ${RefusalText.retryFailed}` : "";

  return (
    <Alert
      announcement={`${RefusalText.title}. ${change}. ${sentence}${again}`}
      announce={announce}
    >
      <Card padded style={styles.card}>
        <View style={[styles.bar, { backgroundColor: color.danger }]} />
        <View style={styles.title}>
          <Icon name="alertCircle" color={color.danger} size={22} />
          <Text variant="headline" weight="bold" style={{ color: color.danger }}>
            {RefusalText.title}
          </Text>
        </View>
        <View style={styles.text}>
          <Text variant="callout" weight="semibold">
            {change}
          </Text>
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {sentence}
          </Text>
          {retryFailed ? (
            <Text variant="callout" weight="semibold" style={{ color: color.danger }}>
              {RefusalText.retryFailed}
            </Text>
          ) : null}
        </View>
        {kept === undefined ? null : (
          <Text
            variant="callout"
            selectable
            style={[styles.kept, { borderColor: color.hairline, backgroundColor: color.canvas }]}
          >
            {kept}
          </Text>
        )}
        <View style={styles.actions}>
          {onRetry === undefined ? null : (
            <Button small kind="outline" icon="retry" label="Nochmal versuchen" onPress={onRetry} />
          )}
          <Link label="Verwerfen" onPress={onDismiss} />
        </View>
      </Card>
    </Alert>
  );
}

const styles = StyleSheet.create({
  card: { gap: Tokens.space.md },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  title: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  text: { gap: Tokens.space.xxs },
  kept: { borderWidth: 1, borderRadius: Tokens.radius.cell, padding: Tokens.space.sm },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Tokens.space.md },
});
