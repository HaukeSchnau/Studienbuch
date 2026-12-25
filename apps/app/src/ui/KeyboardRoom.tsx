import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  type ScrollView,
  type StyleProp,
  TextInput,
  useWindowDimensions,
  type ViewStyle,
} from "react-native";

export interface KeyboardRoomProps {
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** A screen that ends where the keyboard begins, so what stands at its bottom stays in view. */
export function KeyboardRoom({ style, children }: KeyboardRoomProps) {
  return (
    <KeyboardAvoidingView behavior="padding" style={style}>
      {children}
    </KeyboardAvoidingView>
  );
}

/**
 * Keeps the field someone types in in view as the room for it changes. iOS scrolls to a field for its
 * keyboard, but not for the taller sheet that then offers a password. Spread it on the scroll view.
 */
export function useFieldInView() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);

  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const content = ref.current?.getInnerViewRef();
    const field = TextInput.State.currentlyFocusedInput();

    if (content === null || content === undefined) return;

    field?.measureLayout(content, (_left, top, _width, height) =>
      ref.current?.scrollTo({ y: Math.max(0, top + (height - layout.height) / 2) }),
    );
  };

  return { ref, onLayout };
}

/** How tall the screen is above the keyboard, or whole without one (KeyboardRoom.web.tsx on the web). */
export function useRoomHeight() {
  const { height } = useWindowDimensions();
  const [covered, setCovered] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) =>
      setCovered(endCoordinates.height),
    );

    const hidden = Keyboard.addListener("keyboardDidHide", () => setCovered(0));

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return height - covered;
}
