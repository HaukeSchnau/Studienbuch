import { useId, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputFocusEvent,
  type TextInputProps,
  type TextStyle,
} from "react-native";

import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

declare module "react-native" {
  // react-native-web writes them to the DOM. Native has no invalid state, so the hint carries it.
  interface AccessibilityProps {
    readonly "aria-invalid"?: boolean | undefined;
    readonly "aria-describedby"?: string | undefined;
  }
}

export interface FieldProps extends Omit<TextInputProps, "style"> {
  readonly label: string;
  /** A line under the field, such as "Mindestens 10 Zeichen". */
  readonly hint?: string | undefined;
  /** "486/500" at the hint's right: how much of a limit the text uses. */
  readonly counter?: { readonly count: number; readonly limit: number } | undefined;
  /**
   * Outlines the field in red, for a value that can't be saved. The form's error box says why, so
   * the hint keeps its own colour.
   */
  readonly invalid?: boolean;
  /**
   * The old web's grey pill with a blue ring on focus, for the sign-in and setup cards. The label
   * sits above it in ink.
   */
  readonly pill?: boolean;
  /** A line to write on, for a form on a `Paper`. The label sits above it. */
  readonly line?: boolean;
  /** Type for one kind of value, such as the access code's spaced capitals. */
  readonly inputStyle?: StyleProp<TextStyle>;
  /** A mark at the field's right end, such as the tick of a complete access code. */
  readonly trailing?: ReactNode;
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
}

/**
 * A labelled text field, filled from the tokens. Editing, autofill and keyboards stay native, and
 * every TextInput prop passes through. A green outline shows where the keyboard types; a read-only
 * field has no fill.
 */
export function Field({
  label,
  hint,
  counter,
  invalid = false,
  pill = false,
  line = false,
  inputStyle,
  trailing,
  ref,
  ...input
}: FieldProps) {
  const { color } = Theme.useTheme();
  const focus = useFocused(input);
  const hintId = useId();
  const readOnly = input.readOnly === true || input.editable === false;

  // A focused pill field is ringed solid, in red when invalid; an invalid one keeps a faint red ring.
  const ring = invalid ? color.danger : color.fieldRing;

  // A read-only field takes no input, so it keeps the faint hairline rather than a field's edge.
  const edge = invalid
    ? color.danger
    : focus.focused
      ? color.accent
      : readOnly
        ? color.hairline
        : color.fieldEdge;

  // An invalid field is already outlined in red, so the focus thickens the outline. The padding gives
  // back the extra points, so the text stays where it is.
  const thickness =
    invalid && focus.focused
      ? border.invalidFocused
      : invalid || focus.focused
        ? border.emphasised
        : border.normal;

  return (
    <View style={[styles.field, pill ? styles.pillField : null]}>
      <Text
        variant="subhead"
        weight={pill || line ? "medium" : "semibold"}
        style={pill || line ? [styles.pillLabel, { color: color.ink }] : { color: color.inkSoft }}
      >
        {label}
      </Text>
      <View style={styles.box}>
        {/* The frame wears the edge, the fill and the ring: on Android a text field falls back to the
            system's padding whenever its own background changes. It is always a view of its own: the
            lift would otherwise make it one at the tap, and the input would move into it and lose the
            focus. */}
        <View
          collapsable={false}
          style={[
            styles.frame,
            input.multiline === true ? styles.multiline : null,
            pill
              ? [
                  styles.pill,
                  {
                    backgroundColor: color.fieldFill,
                    borderColor: focus.focused ? ring : color.fieldEdge,
                    boxShadow: focus.focused
                      ? `0 0 0 3px ${ring}`
                      : invalid
                        ? `0 0 0 3px ${color.fieldRingInvalid}`
                        : "none",
                  },
                  focus.focused ? styles.pillFocused : null,
                ]
              : line
                ? [
                    styles.line,
                    {
                      borderColor: invalid ? color.danger : color.ink,
                      boxShadow: focus.focused ? `0 0 0 3px ${ring}` : "none",
                    },
                  ]
                : {
                    borderWidth: thickness,
                    backgroundColor: readOnly ? "transparent" : color.canvas,
                    borderColor: edge,
                  },
            focus.focused ? focusOutline : null,
          ]}
        >
          <TextInput
            ref={ref}
            accessibilityLabel={label}
            accessibilityHint={hint}
            aria-invalid={invalid}
            aria-describedby={hint === undefined ? undefined : hintId}
            placeholderTextColor={color.inkSoft}
            selectionColor={color.accent}
            {...input}
            onFocus={focus.onFocus}
            onBlur={focus.onBlur}
            style={[
              styles.input,
              pill
                ? [styles.pillInput, trailing === undefined ? null : styles.pillTrailing]
                : line
                  ? styles.lineInput
                  : {
                      paddingHorizontal: Tokens.space.lg - (thickness - border.normal),
                      paddingVertical: Tokens.space.md - (thickness - border.normal),
                    },
              input.multiline === true ? styles.topAligned : null,
              { color: readOnly && !pill && !line ? color.inkSoft : color.ink },
              inputStyle,
            ]}
          />
        </View>
        {trailing === undefined ? null : <View style={styles.trailing}>{trailing}</View>}
      </View>
      {hint === undefined && counter === undefined ? null : (
        <View style={styles.hint}>
          <Text
            id={hintId}
            aria-live="polite"
            variant="footnote"
            weight={pill ? "regular" : "medium"}
            style={[styles.hintText, pill ? styles.pillHint : null, { color: color.inkSoft }]}
          >
            {hint}
          </Text>
          {counter === undefined ? null : (
            <Text variant="footnote" weight="medium" style={{ color: color.inkSoft }}>
              {`${String(counter.count)}/${String(counter.limit)}`}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * Whether the field has focus, for its outline. It wraps the caller's `onFocus` and `onBlur`, so
 * both still run.
 */
export function useFocused({ onFocus, onBlur }: Pick<TextInputProps, "onFocus" | "onBlur">) {
  const [focused, setFocused] = useState(false);

  return {
    focused,
    onFocus: (event: TextInputFocusEvent) => {
      setFocused(true);
      onFocus?.(event);
    },
    onBlur: (event: TextInputFocusEvent) => {
      setFocused(false);
      onBlur?.(event);
    },
  };
}

const border = { normal: 1, emphasised: 2, invalidFocused: 3 } as const;

/**
 * The focus mark for forced colours (Windows contrast themes): they drop a ring's shadow and paint
 * every border alike, but paint a transparent outline. Elsewhere it shows nothing.
 */
export const focusOutline = {
  outlineStyle: "solid",
  outlineWidth: 3,
  outlineColor: "transparent",
} as const;

const styles = StyleSheet.create({
  field: { gap: Tokens.space.xs },
  frame: {
    minHeight: Tokens.layout.minTarget + 4,
    borderRadius: Tokens.radius.field,
    borderWidth: border.normal,
  },
  input: {
    flexGrow: 1,
    // The frame shows the focus, so the browser's own ring would only cover it.
    outlineStyle: "solid",
    outlineWidth: 0,
    // The browser fills an autofilled field to its own corners.
    borderRadius: Tokens.radius.field,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.md,
    fontFamily: Theme.fontFamily,
    fontSize: Tokens.type.body.size,
    fontWeight: Tokens.type.body.weight,
  },
  multiline: { minHeight: 112 },
  box: { justifyContent: "center" },
  trailing: { position: "absolute", right: Tokens.space.md, pointerEvents: "none" },
  hint: { flexDirection: "row", justifyContent: "space-between", gap: Tokens.space.md },
  hintText: { flexShrink: 1 },
  // The old web's Field and Input: text-sm label, h-12 pill, text-xs hint, gap-2.
  pillField: { gap: Tokens.space.sm },
  pillLabel: { fontSize: 14, lineHeight: 20 },
  pill: { minHeight: Tokens.layout.minTarget, borderRadius: Tokens.radius.pill },
  topAligned: { textAlignVertical: "top" },
  pillInput: { borderRadius: Tokens.radius.pill, fontSize: 16 },
  // The drawing's form on paper: a thick rule under 21 points of heavy type.
  line: {
    minHeight: Tokens.layout.minTarget,
    borderWidth: 0,
    borderBottomWidth: 3,
    // Safari draws rounded corners as a hairline round the whole field once the paper is tilted.
    borderRadius: 0,
  },
  lineInput: {
    borderRadius: 0,
    paddingHorizontal: Tokens.space.xs,
    paddingVertical: Tokens.space.sm,
    fontSize: 21,
    fontWeight: "800",
  },
  // Room for the trailing mark.
  pillTrailing: { paddingRight: Tokens.layout.minTarget },
  // The field lifts 2 points while it has the keyboard.
  pillFocused: { transform: [{ translateY: -2 }] },
  pillHint: { fontSize: 12, lineHeight: 16 },
});
