import { ChosenGround } from "@stu/ui/ChosenGround";
import { Checkable } from "@stu/ui/Checkable";
import { Drawing } from "@stu/ui/Drawing";
import { notePaper } from "@stu/ui/Note";
import { Press } from "@stu/ui/Press";
import { StackingRow } from "@stu/ui/StackingRow";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusPastDisabled } from "@stu/ui/useFocusPastDisabled";
import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Switch, useWindowDimensions, View } from "react-native";

import { ForShow } from "./ForShow.tsx";
import type { Links } from "./Links.ts";

declare module "react-native" {
  interface SwitchProps {
    /** react-native-web's colour for the thumb of a switch that is on. Native ignores it. */
    readonly activeThumbColor?: string;
  }
}

export interface SettingsGroupProps {
  /** The heading on top, for a list long enough to need parts, such as the licences. */
  readonly title?: string;
  readonly children: ReactNode;
}

/** Rows that stand on the canvas as one plain list, as on Profil. */
export function SettingsGroup({ title, children }: SettingsGroupProps) {
  return (
    <View>
      {title === undefined ? null : (
        <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
          {title}
        </Heading>
      )}
      {children}
    </View>
  );
}

interface LineProps {
  /** The sticker at the start, as SVG markup. A list without any starts with its text. */
  readonly art?: string;
  readonly title: string;
  readonly detail?: string | undefined;
  /** The first row of a list has no line above it. */
  readonly first?: boolean;
}

interface RowProps extends LineProps {
  /**
   * Something is at risk or missing, such as a notebook only this device opens: a yellow "note". A
   * page has one at most, so what matters less beside it takes the "dot" before its detail.
   */
  readonly mark?: "note" | "dot" | undefined;
  /** The detail is still being read, as "Wird geprüft …". */
  readonly pending?: boolean;
  /** Its own press still runs, as "Entfernen": it can't be pressed again, and says so. */
  readonly busy?: boolean;
  /** Its page stands beside the list. `undefined` where there is none beside. */
  readonly chosen?: boolean | undefined;
}

/**
 * A row opens a screen of the app with `onPress`, or leaves it as `Links.press` says. A `disabled`
 * row is shown and said, but not pressable, such as what this device can't do.
 */
export type SettingsRowProps = RowProps &
  ({ readonly onPress: () => void } | Links.Press | { readonly disabled: true });

/** One row that opens a page: a sticker, and the title with a line below. */
export function SettingsRow({
  art,
  title,
  detail,
  first = false,
  mark,
  pending = false,
  busy = false,
  chosen,
  ...target
}: SettingsRowProps) {
  const { color } = Theme.useTheme();
  const note = mark === "note";
  const dot = mark === "dot";
  const ref = useFocusPastDisabled(busy);

  return (
    <Press
      ref={ref}
      {...target}
      // The name too, as TalkBack reads nothing but "busy" for a row named by its text.
      {...(busy ? { disabled: true, "aria-busy": true, accessibilityLabel: title } : null)}
      accessibilityRole={"href" in target ? "link" : "button"}
      // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
      aria-pressed={chosen}
      accessibilityState={chosen === undefined ? undefined : { selected: chosen }}
      style={({ pressed }) => [
        styles.row,
        note
          ? [notePaper, styles.note, { backgroundColor: color.note }]
          : { borderTopWidth: first ? 0 : 1, borderColor: color.rule },
        "disabled" in target ? null : styles.pressable,
        pressed ? styles.pressed : null,
      ]}
    >
      {/* A note keeps its own paper. */}
      {chosen === true && !note ? <ChosenGround /> : null}
      <StackingRow
        fitsNarrow
        lead={<Art xml={art} />}
        trail={
          pending || busy ? (
            <ActivityIndicator accessibilityLabel="Lädt" color={color.inkSoft} />
          ) : undefined
        }
      >
        <Lines
          title={title}
          detail={detail}
          ink={note ? color.noteInk : color.ink}
          soft={note ? color.noteInk : dot ? color.ink : color.inkSoft}
          dot={dot}
        />
      </StackingRow>
    </Press>
  );
}

export interface SettingsSwitchProps extends LineProps {
  readonly value: boolean;
  /** Called with the value the student asks for; the switch moves once `value` follows. */
  readonly onChange: (value: boolean) => void;
  /** Shown, and said, but not pressable, such as a setting this device can't have. */
  readonly disabled?: boolean;
}

/**
 * One row with a switch: a sticker, the title with a line below, the switch. The whole row toggles it
 * and reads to a screen reader as one switch, its title and line included.
 */
export function SettingsSwitch({
  art,
  title,
  detail,
  first = false,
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
        { borderTopWidth: first ? 0 : 1, borderColor: color.rule },
        pressed ? styles.pressed : null,
      ]}
    >
      <StackingRow
        fitsNarrow
        lead={<Art xml={art} />}
        trail={
          <ForShow>
            <Switch
              value={value}
              disabled={disabled}
              trackColor={{ true: color.accent, false: color.inkSoft }}
              thumbColor="#FFFFFF"
              activeThumbColor="#FFFFFF"
              focusable={false}
            />
          </ForShow>
        }
      >
        <Lines title={title} detail={detail} ink={color.ink} soft={color.inkSoft} />
      </StackingRow>
    </Checkable>
  );
}

function Art({ xml }: { readonly xml: string | undefined }) {
  return xml === undefined ? null : <Drawing xml={xml} size={42} />;
}

/** The row's title with its line below. */
function Lines({
  title,
  detail,
  ink,
  soft,
  dot = false,
}: Pick<LineProps, "title" | "detail"> & {
  readonly ink: string;
  readonly soft: string;
  readonly dot?: boolean;
}) {
  return (
    <View>
      <Text variant="headline" weight="heavy" style={{ color: ink }}>
        {title}
      </Text>
      {detail === undefined ? null : (
        <View style={styles.line}>
          {dot ? <Dot /> : null}
          <Text
            variant="subhead"
            weight={dot ? "heavy" : "bold"}
            style={[styles.detail, { color: soft }]}
          >
            {detail}
          </Text>
        </View>
      )}
    </View>
  );
}

/** Stands in the middle of its line, whose height the phones scale with the text. */
function Dot() {
  const { color } = Theme.useTheme();
  const { fontScale } = useWindowDimensions();
  const size = 12 * fontScale;

  return (
    <View
      style={[
        styles.dot,
        { width: size, height: size, marginTop: Tokens.space.xs * fontScale },
        { backgroundColor: color.dayOpen, borderColor: color.warning },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  row: { justifyContent: "center", minHeight: 68, paddingVertical: Tokens.space.sm },
  note: { marginVertical: Tokens.space.xs },
  pressable: { cursor: "pointer" },
  pressed: { opacity: 0.7 },
  line: { flexDirection: "row", gap: Tokens.space.sm },
  // The rim holds 3:1 against the canvas, which no yellow does.
  dot: { borderRadius: Tokens.radius.pill, borderWidth: 2 },
  detail: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
});
