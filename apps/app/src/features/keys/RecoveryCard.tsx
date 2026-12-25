import { useFocused } from "@stu/ui/Field";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { type ReactNode, useRef, useState } from "react";
import { StyleSheet, TextInput, type TextInputSelectionChangeEvent, View } from "react-native";

import { ShownSecret } from "../../infra/device/ShownSecret.ts";
import { TypedCode } from "../account/TypedCode.ts";

// The back of the Notfallkarte (D147), with its code and the warnings, and the field that types a code
// onto it.

// Legal's words (25.12.2026).
const warning =
  "Wer ihn hat, kommt auch hinein. Gib ihn nur in der Studienbuch-App ein. Studienbuch fragt dich nie per E-Mail, Nachricht oder Telefon danach.";

/** The card's back around its code. */
export function CardBack({ children }: { readonly children: ReactNode }) {
  ShownSecret.useShownSecret();

  return (
    <Paper style={[cardStyles.side, styles.back]}>
      <BackText>{children}</BackText>
    </Paper>
  );
}

function BackText({ children }: { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <>
      <Text variant="subhead" weight="heavy" style={{ color: cardRed }}>
        Studienbuch Notfallkarte
      </Text>
      {children}
      <Text variant="footnote" weight="bold" style={[styles.warning, { color: color.inkSoft }]}>
        {warning}
      </Text>
    </>
  );
}

/** Up to twice its size two groups of the code still stand side by side at 320 points. */
const typedScale = 2;

export interface TypedCardProps {
  /** What the card does here, above its code. */
  readonly lead?: string;
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onSubmitEditing: () => void;
  /** While its code is checked. */
  readonly readOnly: boolean;
  readonly invalid: boolean;
  /** On the card under the code, such as a place for a stamp. */
  readonly children?: ReactNode;
}

/** The code typed onto the card's back, in the card's own type. */
export function TypedCard({ lead, children, ...field }: TypedCardProps) {
  return (
    <CardBack>
      {lead === undefined ? null : <Text variant="footnote">{lead}</Text>}
      <TypedField {...field} />
      {children}
    </CardBack>
  );
}

/**
 * The field on the card, a component of its own because the paper around it sets its colours. Behind
 * it lie lines for what is still missing, set in the same type, so both wrap alike and the lines set
 * the field's height.
 */
function TypedField({
  value,
  onChangeText,
  onSubmitEditing,
  readOnly,
  invalid,
}: Omit<TypedCardProps, "lead" | "children">) {
  const { color } = Theme.useTheme();
  const shown = TypedCode.cardShown(value);
  const typing = useCardTyping(shown, onChangeText);
  const focus = useFocused({});

  return (
    <View style={styles.field}>
      <Text
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no"
        variant="title2"
        weight="heavy"
        // The field has none, and a ramp would scale the lines apart from what is typed on them.
        dynamicTypeRamp={undefined}
        maxFontSizeMultiplier={typedScale}
        style={[cardStyles.code, styles.type, styles.typed, styles.lines, { color: color.surface }]}
      >
        {shown}
        <Text
          variant="title2"
          dynamicTypeRamp={undefined}
          maxFontSizeMultiplier={typedScale}
          style={[cardStyles.code, styles.type, { color: color.fieldEdge }]}
        >
          {TypedCode.cardMissing(shown)}
        </Text>
      </Text>
      <TextInput
        multiline
        maxFontSizeMultiplier={typedScale}
        // Enter sends it, as in any field for one value. The web knows only the older name.
        submitBehavior="blurAndSubmit"
        blurOnSubmit
        accessibilityLabel="Code von deiner Notfallkarte"
        accessibilityHint="Groß- und Kleinschreibung, Leerzeichen und Bindestriche sind egal."
        aria-invalid={invalid}
        value={shown}
        onChangeText={typing.onChangeText}
        selection={typing.selection}
        onSelectionChange={typing.onSelectionChange}
        onFocus={focus.onFocus}
        onBlur={focus.onBlur}
        onSubmitEditing={onSubmitEditing}
        readOnly={readOnly}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
        selectionColor={color.accent}
        returnKeyType="go"
        style={[
          StyleSheet.absoluteFill,
          cardStyles.code,
          styles.type,
          styles.typed,
          styles.input,
          { color: color.ink },
          // The outline is there from the start: on Android a text field falls back to the system's
          // padding when it gets its first one.
          {
            outlineStyle: "solid",
            outlineWidth: focus.focused || invalid ? 3 : 0,
            outlineColor: invalid ? color.danger : color.fieldRing,
          },
        ]}
      />
    </View>
  );
}

/**
 * The caret of the typed code, which rewriting the text would move to the end: `selection` sets it once
 * after an edit that was rewritten and lets go at the next move. A code that didn't come from typing,
 * as from the password manager, has the caret behind it.
 */
export function useCardTyping(shown: string, onChangeText: (text: string) => void) {
  const [selection, setSelection] = useState<TypedCode.Selection | undefined>(undefined);
  const before = useRef({ text: shown, at: { start: shown.length, end: shown.length } });

  return {
    selection,
    onSelectionChange: ({ nativeEvent }: TextInputSelectionChangeEvent) => {
      before.current = { text: shown, at: nativeEvent.selection };
      setSelection(undefined);
    },
    onChangeText: (text: string) => {
      const known = before.current.text === shown;
      const at = known ? before.current.at : { start: shown.length, end: shown.length };
      const next = TypedCode.card(shown, text, at);
      const caret = { start: next.caret, end: next.caret };

      before.current = { text: next.value, at: caret };
      onChangeText(next.value);
      // A phone's keyboard goes on composing where nothing was rewritten.
      setSelection(next.value === text ? undefined : caret);
    },
  };
}

/** The card's red, on its front and in the name on its back. White on it reads 5.5:1. */
export const cardRed = "#C4303A";

/** What both sides of the card share, and every place that shows its code. */
export const cardStyles = StyleSheet.create({
  side: { flexGrow: 1, minHeight: 214, borderRadius: 22, borderBottomRightRadius: 22 },
  groups: { flexDirection: "row", flexWrap: "wrap", rowGap: Tokens.space.xs },
  // No letterSpacing: Android measured a group too narrow with it and broke its last letter off.
  code: { fontVariant: ["tabular-nums"], fontFamily: Theme.codeFontFamily },
});

const styles = StyleSheet.create({
  back: { gap: Tokens.space.sm },
  warning: { marginTop: Tokens.space.sm, fontSize: 14, lineHeight: 18 },
  // The ring of the focus lies in the card's own margin.
  field: { margin: -Tokens.space.xs },
  type: { fontSize: 21, lineHeight: 34, letterSpacing: 0 },
  typed: { padding: Tokens.space.xs },
  // Android's field is a little taller than its lines, and scrolls the first one away without the room.
  lines: { includeFontPadding: false, paddingBottom: Tokens.space.lg },
  input: {
    fontWeight: "800",
    borderRadius: 8,
    textAlignVertical: "top",
    includeFontPadding: false,
  },
});
