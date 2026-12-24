import { Springs } from "./Springs.ts";

declare module "react-native" {
  // React Native for the web's CSS transition props.
  interface ViewStyle {
    readonly transitionProperty?: string;
    readonly transitionDuration?: string;
    readonly transitionDelay?: string;
    readonly transitionTimingFunction?: string;
  }
}

/** The style of a view on the web whose `transform` moves on the named spring when it changes. */
export const moves = (spring: Springs.SpringName) => ({
  transitionProperty: "transform",
  ...Springs.css(spring),
});
