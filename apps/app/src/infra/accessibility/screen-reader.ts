import { AccessibilityInfo } from "react-native";
import * as Atom from "effect/reactivity/Atom";

/** Whether VoiceOver or TalkBack is on, for what would otherwise go before they reach it. */
export const screenReaderOn = Atom.make((get) => {
  const changed = AccessibilityInfo.addEventListener("screenReaderChanged", (on) =>
    get.setSelf(on),
  );

  get.addFinalizer(() => changed.remove());
  void AccessibilityInfo.isScreenReaderEnabled().then((on) => get.setSelf(on));

  return false;
});
