import { StyleSheet, View } from "react-native";

import { sides } from "./sides.ts";
import type { TurnProps } from "./Turn.tsx";
import { useTurn } from "./useTurn.web.ts";

declare module "react-native" {
  // React Native for the web takes the DOM's `inert`, which keeps the keyboard out as well.
  interface ViewProps {
    readonly inert?: boolean | undefined;
  }
}

/** Turn.tsx on the web, with frames of its own, so the web loads no Reanimated. */
export function Turn({ front, back, turned, onTurn, style }: TurnProps) {
  const { card, frontSide, backSide, handlers } = useTurn(turned, onTurn);

  return (
    <View ref={card} {...handlers} style={[sides.card, styles.turns, style]}>
      <View ref={frontSide} aria-hidden={turned} inert={turned} style={sides.side}>
        {front}
      </View>
      <View ref={backSide} aria-hidden={!turned} inert={!turned} style={[sides.side, sides.back]}>
        {back}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down stay with the browser's scrolling.
  turns: { touchAction: "pan-y" },
});
