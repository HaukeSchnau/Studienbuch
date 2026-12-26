import { Press } from "./Press.tsx";
import type { ComponentRef, ReactNode, RefObject } from "react";
import {
  StyleSheet,
  type PressableStateCallbackType,
  type StyleProp,
  type View,
  type ViewStyle,
} from "react-native";

import { spaceKey } from "./space-key.ts";
import { Tokens } from "./Tokens.ts";
import type { KeptFocus } from "./useKeptFocus.ts";

export interface CheckableProps {
  /** A checkbox or a switch toggles; a radio is one option of the `radiogroup` around it. */
  readonly kind: "checkbox" | "radio" | "switch";
  readonly checked: boolean;
  readonly onPress: () => void;
  /** What a screen reader says where the text inside doesn't, such as the homework's title. */
  readonly label?: string;
  /** `useKeptFocus` of the control's item, when a list may move it, such as a homework card. */
  readonly kept?: KeptFocus["control"];
  /** Of the pressable itself, where nothing is `kept`. */
  readonly ref?: RefObject<ComponentRef<typeof View> | null> | undefined;
  readonly style?: (state: PressableStateCallbackType) => StyleProp<ViewStyle>;
  /** Shown, and said, but not pressable, such as a choice a running step has read. */
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

/**
 * The pressable under every checkbox, switch and choice. It states its role and checked state to
 * VoiceOver, TalkBack and the browser, answers Space and Enter on the web, and takes at least the
 * larger platform minimum as its touch target. Its look comes from `children` and `style`.
 */
export function Checkable({
  kind,
  checked,
  onPress,
  label,
  kept,
  ref,
  style,
  disabled = false,
  children,
}: CheckableProps) {
  const press = () => {
    kept?.onUsed();
    onPress();
  };

  return (
    <Press
      ref={kept?.ref ?? ref}
      onFocus={kept?.onFocus}
      accessibilityRole={kind}
      aria-checked={checked}
      aria-disabled={disabled}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={press}
      {...(disabled ? {} : spaceKey(press))}
      style={(state) => [styles.target, disabled ? styles.disabled : null, style?.(state)]}
    >
      {children}
    </Press>
  );
}

const styles = StyleSheet.create({
  target: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    cursor: "pointer",
  },
  disabled: { opacity: 0.5, cursor: "auto" },
});
