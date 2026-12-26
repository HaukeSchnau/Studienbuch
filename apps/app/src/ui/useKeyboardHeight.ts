import { useEffect, useState } from "react";
import { Keyboard, Platform, useWindowDimensions, type KeyboardMetrics } from "react-native";

/**
 * How much of the window the open keyboard covers, 0 while it is closed (useKeyboardHeight.web.ts). An
 * iPad's window can end above it. Android's number leaves out the navigation bar below the keyboard.
 */
export function useKeyboardHeight() {
  const [open, setOpen] = useState<KeyboardMetrics>();
  const { height: window } = useWindowDimensions();

  useEffect(() => {
    // Android has no event before the keyboard moves.
    const ios = Platform.OS === "ios";

    const shown = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (event) =>
      setOpen(event.endCoordinates),
    );

    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setOpen(undefined),
    );

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  if (open === undefined) return 0;

  if (Platform.OS !== "ios") return open.height;

  // `screenY` counts from the window's top. With cross-fading transitions iOS reports it as 0.
  return Math.min(open.height, Math.max(0, window - open.screenY));
}
