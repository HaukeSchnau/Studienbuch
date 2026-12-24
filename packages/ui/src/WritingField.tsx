import type { ComponentRef, Ref } from "react";
import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";

import { focusOutline, useFocused } from "./Field.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface WritingFieldProps extends Omit<
  TextInputProps,
  "style" | "placeholder" | "multiline" | "accessibilityLabel"
> {
  /** What to write, in the empty field and as its name. */
  readonly label: string;
  /** The sheet's main line, in large type. */
  readonly large?: boolean;
  /** Starts one line tall, for a few words such as a grade's topic. */
  readonly short?: boolean;
  /** "100 von 500" in its corner: how much of a limit the text uses. */
  readonly counter?: { readonly count: number; readonly limit: number } | undefined;
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
}

/**
 * A field to write in on a sheet: filled, without an edge, and named by the question in it. It grows
 * with its text on the phones. A blue ring shows where the keyboard types.
 */
export function WritingField({
  label,
  large = false,
  short = false,
  counter,
  ref,
  ...input
}: WritingFieldProps) {
  const { color } = Theme.useTheme();
  const focus = useFocused(input);

  return (
    // The frame wears the fill and the ring: on Android a text field loses its padding once its own
    // background changes.
    <View
      style={[
        styles.frame,
        {
          backgroundColor: color.sheetField,
          boxShadow: focus.focused ? `0 0 0 3px ${color.fieldRing}` : "none",
        },
        focus.focused ? focusOutline : null,
      ]}
    >
      <TextInput
        ref={ref}
        multiline
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={color.inkSoft}
        selectionColor={color.accent}
        {...input}
        onFocus={focus.onFocus}
        onBlur={focus.onBlur}
        style={[
          styles.field,
          large ? styles.large : styles.body,
          short ? styles.short : null,
          counter === undefined ? null : styles.counted,
          { color: color.ink },
        ]}
      />
      {counter === undefined ? null : (
        <Text variant="footnote" weight="bold" style={[styles.counter, { color: color.inkSoft }]}>
          {`${String(counter.count)} von ${String(counter.limit)}`}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { borderRadius: 18 },
  field: {
    // The frame shows the focus, so the browser's own ring would only cover it.
    outlineStyle: "solid",
    outlineWidth: 0,
    paddingHorizontal: Tokens.space.lg,
    paddingTop: Tokens.space.md,
    paddingBottom: Tokens.space.md,
    fontFamily: Theme.fontFamily,
    textAlignVertical: "top",
  },
  // Two lines.
  large: { minHeight: 78, fontSize: 20, lineHeight: 26, fontWeight: "800" },
  body: { minHeight: 112, fontSize: 16, lineHeight: 22, fontWeight: "700" },
  short: { minHeight: 48 },
  // Room for the count below the text.
  counted: { paddingBottom: Tokens.space.xxl },
  counter: {
    position: "absolute",
    right: Tokens.space.lg,
    bottom: Tokens.space.sm,
    pointerEvents: "none",
  },
});
