import { type StyleProp, View, type ViewStyle } from "react-native";

import { Glide } from "./Glide.tsx";
import { LinePill, type LinePillProps } from "./LinePill.tsx";

declare module "react-native" {
  // What React Native for the web passes on to the browser.
  interface ViewProps {
    readonly inert?: boolean;
  }
}

export interface HeaderAction extends LinePillProps {
  readonly shown: boolean;
}

/** A page's `HeaderAction`, which springs in when `shown` turns true, and out again. It keeps its room. */
export function HeaderPill({
  action,
  style,
}: {
  readonly action: HeaderAction;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      // A view of its own, so hiding it from screen readers builds nothing anew.
      collapsable={false}
      aria-hidden={!action.shown}
      inert={!action.shown}
      pointerEvents={action.shown ? "box-none" : "none"}
      style={style}
    >
      <Glide spring="tab" scale={action.shown ? 1 : 0}>
        <LinePill label={action.label} focusable={action.shown} onPress={action.onPress} />
      </Glide>
    </View>
  );
}
