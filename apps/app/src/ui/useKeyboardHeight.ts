import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

/** The open keyboard's height on the phones, 0 while it is closed (useKeyboardHeight.web.ts). */
export function useKeyboardHeight() {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    // Android has no event before the keyboard moves.
    const ios = Platform.OS === "ios";

    const shown = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (event) =>
      setHeight(event.endCoordinates.height),
    );

    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setHeight(0),
    );

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return height;
}
