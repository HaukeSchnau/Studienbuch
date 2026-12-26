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
  /** Rows with more to show open it. */
  readonly onPress?: (() => void) | undefined;
  /** The mark at the end of a row whose press does something else than open a screen. */
  readonly icon?: IconName | undefined;
  /** What the press does, for a screen reader, when the icon says it only to the eye. */
  readonly hint?: string | undefined;
  /**
   * The detail answers a press, such as "Kopiert", so a screen reader reads it out when it shows.
   * An empty detail keeps its line, so the list doesn't jump while the next answer comes.
   */
  readonly live?: boolean;
  /** The title is a code someone may type off the screen, so it takes the monospaced face. */
  readonly code?: boolean;
  /** The first row of a list has no line above it. */
  readonly first?: boolean;
}

/** One line of Diagnose, standing on the canvas as the rows of Profil do. */
export function StatusRow({
  label,
  title,
  detail,
  status,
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
    ok: color.ink,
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
        { borderTopColor: color.rule, borderTopWidth: first ? 0 : 1 },
        onPress === undefined ? null : styles.pressable,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.text}>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {label}
        </Text>
        <Text
          variant="headline"
          weight="heavy"
          android_hyphenationFrequency={code ? "none" : "normal"}
          style={[{ color: titleColor }, code ? styles.code : null]}
        >
          {title}
        </Text>
        {detail === undefined ? null : (
          // On Android a selectable Text is its own focusable node, which TalkBack leaves out of
          // the row's text, so a live detail must not be selectable or its change is never read.
          <Text
            variant="subhead"
            weight="bold"
            selectable={!live}
            style={[styles.detail, { color: color.inkSoft }]}
          >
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
    minHeight: 68,
    paddingVertical: Tokens.space.sm,
  },
  pressable: { cursor: "pointer" },
  pressed: { opacity: 0.7 },
  text: { flex: 1 },
  detail: { fontSize: 14, lineHeight: 19 },
  code: { fontFamily: Theme.codeFontFamily },
  badge: {
    width: 30,
    height: 30,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
