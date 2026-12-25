import { Press } from "@stu/ui/Press";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";

export type Status = "ok" | "pending" | "failed" | "missing";

export interface StatusRowProps {
  /** The small line on top, like the time above a lesson. */
  readonly label: string;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly status: Status;
  /** The bar on the left, a subject colour as on a lesson row. */
  readonly accent: string;
  /** Rows with more to show open it. */
  readonly onPress?: (() => void) | undefined;
  /** The mark at the end of a row whose press does something else than open a screen. */
  readonly icon?: IconName | undefined;
  /** What the press does, for a screen reader, when the icon says it only to the eye. */
  readonly hint?: string | undefined;
  /**
   * The detail answers a press, such as "Kopiert", so a screen reader reads it out when it shows.
   * An empty detail keeps its line, so the card doesn't jump while the next answer comes.
   */
  readonly live?: boolean;
  /** The title is a code someone may type off the screen, so it takes the monospaced face. */
  readonly code?: boolean;
  /** The first row of a card has no line above it. */
  readonly first?: boolean;
}

/** One line of the diagnostics card, shaped like a lesson in the Übersicht. */
export function StatusRow({
  label,
  title,
  detail,
  status,
  accent,
  onPress,
  icon,
  hint,
  live = false,
  code = false,
  first = false,
}: StatusRowProps) {
  const { color } = Theme.useTheme();

  useAnnounceStatus(live && detail !== "" ? detail : undefined);

  const titleColor = {
    ok: color.accent,
    pending: color.inkSoft,
    failed: color.danger,
    missing: color.inkSoft,
  }[status];

  return (
    <Press
      onPress={onPress}
      disabled={onPress === undefined}
      accessibilityRole={onPress === undefined ? undefined : "button"}
      accessibilityHint={hint}
      accessibilityLiveRegion={live ? "polite" : "none"}
      style={({ pressed }) => [
        styles.row,
        { borderTopColor: color.hairline, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth },
        pressed ? { backgroundColor: color.accentTint } : null,
        onPress === undefined ? null : styles.pressable,
      ]}
    >
      <View style={[styles.bar, { backgroundColor: accent }]} />
      <View style={styles.text}>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {label}
        </Text>
        <Text
          variant={code ? "headline" : "title3"}
          style={[{ color: titleColor }, code ? styles.code : null]}
        >
          {title}
        </Text>
        {detail === undefined ? null : (
          // On Android a selectable Text is its own focusable node, which TalkBack leaves out of
          // the row's text, so a live detail must not be selectable or its change is never read.
          <Text variant="subhead" selectable={!live}>
            {detail === "" ? "\u00a0" : detail}
          </Text>
        )}
      </View>
      {icon === undefined ? (
        <Trail status={status} navigates={onPress !== undefined} />
      ) : (
        <Icon name={icon} color={color.accent} size={24} />
      )}
    </Press>
  );
}

function Trail({ status, navigates }: { readonly status: Status; readonly navigates: boolean }) {
  const { color } = Theme.useTheme();

  switch (status) {
    case "pending":
      return <ActivityIndicator accessibilityLabel="Lädt" color={color.inkSoft} />;
    case "failed":
      return (
        <View style={[styles.badge, { backgroundColor: color.dangerTint }]}>
          <Icon name="alert" color={color.danger} size={20} />
        </View>
      );
    case "missing":
    case "ok":
      return navigates ? (
        <Icon name="chevron" color={color.inkSoft} size={26} />
      ) : status === "ok" ? (
        <Icon name="check" color={color.accent} size={26} />
      ) : null;
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: 62,
    paddingVertical: Tokens.space.md,
    paddingLeft: Tokens.space.xl,
    paddingRight: Tokens.space.lg,
  },
  pressable: { cursor: "pointer" },
  bar: {
    position: "absolute",
    left: 10,
    top: Tokens.space.lg,
    bottom: Tokens.space.lg,
    width: 4,
    borderRadius: 2,
  },
  text: { flex: 1, gap: Tokens.space.xxs },
  code: { fontFamily: Theme.codeFontFamily },
  badge: {
    width: 30,
    height: 30,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
