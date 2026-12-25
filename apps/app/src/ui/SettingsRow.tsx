import { Press } from "@stu/ui/Press";
import { Card } from "@stu/ui/Card";
import { Checkable } from "@stu/ui/Checkable";
import { Icon, type IconName } from "@stu/ui/Icon";
import { MarkerBlob } from "@stu/ui/MarkerBlob";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Switch, View } from "react-native";

import type { Links } from "./Links.ts";

export interface SettingsGroupProps {
  /** The small heading on top, such as "Notizbuch". */
  readonly title: string;
  readonly children: ReactNode;
}

/** A card of settings rows under a small heading, as on Profil (D83). */
export function SettingsGroup({ title, children }: SettingsGroupProps) {
  const { color } = Theme.useTheme();

  return (
    <Card style={styles.group}>
      <Text
        variant="footnote"
        accessibilityRole="header"
        aria-level={2}
        style={[styles.heading, { color: color.inkSoft }]}
      >
        {title}
      </Text>
      {children}
    </Card>
  );
}

interface RowProps {
  readonly icon: IconName;
  /** The subject colour of the glyph's blob. */
  readonly tint: Tokens.SubjectSlot;
  /** Picks the blob's outline, so each row keeps its own. */
  readonly seed: number;
  readonly title: string;
  readonly detail?: string | undefined;
  /** Something works now and is at risk, such as a notebook only this device opens. */
  readonly attention?: boolean;
  /** The detail is still being read, as "Wird geprüft …". */
  readonly pending?: boolean;
}

/**
 * A row opens a screen of the app with `onPress`, or leaves it as `Links.press` says. A `disabled`
 * row is shown and said, but not pressable, such as what this device can't do.
 */
export type SettingsRowProps = RowProps &
  ({ readonly onPress: () => void } | Links.Press | { readonly disabled: true });

/** One row that opens a page: a glyph on its blob, the title with a line below, a chevron. */
export function SettingsRow({
  icon,
  tint,
  seed,
  title,
  detail,
  attention = false,
  pending = false,
  ...target
}: SettingsRowProps) {
  const { color } = Theme.useTheme();
  const ink = attention ? color.warning : color.ink;

  return (
    <Press
      {...target}
      accessibilityRole={"href" in target ? "link" : "button"}
      style={({ pressed }) => [
        styles.row,
        attention ? { backgroundColor: color.warningTint } : null,
        pressed ? { backgroundColor: attention ? color.warningTint : color.accentTint } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <StackingRow
        lead={<Glyph icon={icon} tint={tint} seed={seed} attention={attention} />}
        trail={
          pending ? (
            <ActivityIndicator accessibilityLabel="Lädt" color={color.inkSoft} />
          ) : "disabled" in target ? null : (
            <Icon name="chevron" color={attention ? ink : color.inkSoft} size={22} />
          )
        }
      >
        <Lines title={title} detail={detail} attention={attention} />
      </StackingRow>
    </Press>
  );
}

export interface SettingsSwitchProps {
  readonly icon: IconName;
  readonly tint: Tokens.SubjectSlot;
  readonly seed: number;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly value: boolean;
  /** Called with the value the student asks for; the switch moves once `value` follows. */
  readonly onChange: (value: boolean) => void;
  /** Shown, and said, but not pressable, such as a setting this device can't have. */
  readonly disabled?: boolean;
}

/**
 * One row with a switch: a glyph on its blob, the title with a line below, the switch. The whole
 * row toggles it and reads to a screen reader as one switch, its title and line included.
 */
export function SettingsSwitch({
  icon,
  tint,
  seed,
  title,
  detail,
  value,
  onChange,
  disabled = false,
}: SettingsSwitchProps) {
  const { color } = Theme.useTheme();

  return (
    <Checkable
      kind="switch"
      checked={value}
      onPress={() => onChange(!value)}
      disabled={disabled}
      style={({ pressed }) => [
        styles.row,
        pressed ? { backgroundColor: color.accentTint } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <StackingRow
        lead={<Glyph icon={icon} tint={tint} seed={seed} attention={false} />}
        trail={
          // The row takes the press and speaks for it.
          <View pointerEvents="none" aria-hidden>
            <Switch
              value={value}
              disabled={disabled}
              trackColor={{ true: color.accent }}
              focusable={false}
            />
          </View>
        }
      >
        <Lines title={title} detail={detail} attention={false} />
      </StackingRow>
    </Checkable>
  );
}

/** The row's glyph on its blob, or the warning mark when the row needs attention. */
function Glyph({
  icon,
  tint,
  seed,
  attention,
}: Pick<SettingsRowProps, "icon" | "tint" | "seed"> & { readonly attention: boolean }) {
  const { color, subject } = Theme.useTheme();

  return attention ? (
    <View style={[styles.bang, { backgroundColor: color.warning }]}>
      <Icon name="alert" color={color.warningTint} size={24} />
    </View>
  ) : (
    <MarkerBlob tint={subject[tint].tint} seed={seed} size={glyph}>
      <Icon name={icon} color={subject[tint].text} size={22} />
    </MarkerBlob>
  );
}

/** The row's title with its line below. */
function Lines({
  title,
  detail,
  attention,
}: Pick<SettingsRowProps, "title" | "detail"> & { readonly attention: boolean }) {
  const { color } = Theme.useTheme();
  const ink = attention ? color.warning : color.ink;

  return (
    <View style={styles.text}>
      <Text variant="headline" weight="bold" style={{ color: ink }}>
        {title}
      </Text>
      {detail === undefined ? null : (
        <Text variant="subhead" style={{ color: attention ? ink : color.inkSoft }}>
          {detail}
        </Text>
      )}
    </View>
  );
}

const glyph = 38;

// The pressed row's tint stays this far inside the card's edge.
const inset = Tokens.space.xs;

// The heading, glyphs and text start where a padded card's content does, so the cards on Profil
// share one left edge.
const indent = Tokens.layout.cardPadding - inset;

const styles = StyleSheet.create({
  group: { paddingHorizontal: inset, paddingVertical: Tokens.space.sm },
  heading: {
    marginHorizontal: indent,
    marginTop: Tokens.space.xs,
    marginBottom: Tokens.space.xxs,
  },
  row: {
    justifyContent: "center",
    minHeight: 56,
    paddingVertical: Tokens.space.sm,
    paddingHorizontal: indent,
    // Nested shapes subtract the padding (Tokens.radius).
    borderRadius: Tokens.radius.card - inset,
    cursor: "pointer",
  },
  pressed: { opacity: 0.85 },
  bang: {
    width: glyph,
    height: glyph,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { gap: Tokens.space.xxs },
});
