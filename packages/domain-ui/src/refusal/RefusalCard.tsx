import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Note } from "@stu/ui/Note";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { RefusalText } from "./RefusalText.ts";

export interface Hanging {
  readonly change: string;
  readonly kept?: string | undefined;
  readonly picture?: ReactNode;
}

export interface RefusalCardProps {
  /** What the change was, such as "Abgehakt: Vocabulary Unit 4 lernen". */
  readonly change: string;
  /** Why it was refused, or why a retry was refused again. Its tag picks the sentence. */
  readonly reason: { readonly _tag: string };
  /** Runs the change again from its stored arguments. Absent when a retry can't work. */
  readonly onRetry?: (() => void) | undefined;
  /** A retry was refused again, so `reason` is that retry's. */
  readonly retryFailed?: boolean | undefined;
  /** The entry it was refused for want of is on the device now, so `reason` no longer holds. */
  readonly entryIsBack?: boolean | undefined;
  /** Text the student typed that `change` leaves out, shown so they can copy it. */
  readonly kept?: string | undefined;
  /** The photo the change brought, small enough to stand beside the words. */
  readonly picture?: ReactNode;
  /** The changes that could only fail with this one. The buttons act on them too. */
  readonly hanging?: ReadonlyArray<Hanging> | undefined;
  /** Lets the change go. Absent, like `onRetry`, while another decision has to come first. */
  readonly onDismiss?: (() => void) | undefined;
  /** False while the note's screen is behind another one, which reads the same refusal out. */
  readonly announce: boolean;
}

/**
 * A change that was refused, on a yellow note. Its effect has already left the screen, so the note
 * keeps it, with the reason, until the student tries again or lets it go (sync.md, "Refusals stay
 * visible"). Everything on it keeps one left edge.
 */
export function RefusalCard({
  change,
  reason,
  onRetry,
  retryFailed = false,
  entryIsBack = false,
  kept,
  picture,
  hanging = [],
  onDismiss,
  announce,
}: RefusalCardProps) {
  const { color } = Theme.useTheme();
  const ink = { color: color.noteInk };
  const sentence = entryIsBack ? RefusalText.entryIsBack : RefusalText.sentence(reason);
  const again = retryFailed ? ` ${RefusalText.retryFailed}` : "";

  const also =
    hanging.length === 0
      ? ""
      : ` ${RefusalText.hanging} ${hanging.map((each) => each.change).join(", ")}.`;

  return (
    <Alert
      announcement={`${RefusalText.title}. ${change}. ${sentence}${again}${also}`}
      announce={announce}
    >
      <Note style={styles.note}>
        <View style={picture === undefined ? null : styles.beside}>
          {picture}
          <View style={[styles.text, picture === undefined ? null : styles.words]}>
            <Text variant="headline" weight="heavy" style={ink}>
              {RefusalText.title}
            </Text>
            <Text variant="callout" weight="bold" style={ink}>
              {change}
            </Text>
            <Text variant="callout" style={ink}>
              {sentence}
            </Text>
            {retryFailed ? (
              <Text variant="callout" weight="bold" style={ink}>
                {RefusalText.retryFailed}
              </Text>
            ) : null}
            <Kept text={kept} />
          </View>
        </View>
        {hanging.length === 0 ? null : (
          <View style={styles.text}>
            <Text variant="callout" style={ink}>
              {RefusalText.hanging}
            </Text>
            {hanging.map((each, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the lines have no id and never move
              <View key={index}>
                <Text variant="callout" weight="bold" style={ink}>
                  {each.change}
                </Text>
                <Kept text={each.kept} />
                {each.picture}
              </View>
            ))}
          </View>
        )}
        {onRetry === undefined && onDismiss === undefined ? null : (
          <View style={styles.actions}>
            {onRetry === undefined ? null : (
              <Button small kind="note" label="Nochmal versuchen" onPress={onRetry} />
            )}
            {onDismiss === undefined ? null : (
              <Link variant="subhead" tone="noteInk" label="Verwerfen" onPress={onDismiss} />
            )}
          </View>
        )}
      </Note>
    </Alert>
  );
}

function Kept({ text }: { readonly text: string | undefined }) {
  const { color } = Theme.useTheme();

  return text === undefined ? null : (
    <Text variant="callout" selectable style={{ color: color.noteInk }}>
      {`„${text}“`}
    </Text>
  );
}

const styles = StyleSheet.create({
  note: { gap: Tokens.space.sm },
  text: { gap: Tokens.space.xxs },
  beside: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.lg },
  // At the largest text the words go below the photo.
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Tokens.space.lg,
  },
});
