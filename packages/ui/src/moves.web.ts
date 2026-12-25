import { Springs } from "./Springs.ts";

declare module "react-native" {
  // React Native for the web's CSS transition and animation props. Keyframes take CSS values,
  // transforms as strings, and compile only from a style sheet.
  interface ViewStyle {
    readonly transitionProperty?: string;
    readonly transitionDuration?: string;
    readonly transitionDelay?: string;
    readonly transitionTimingFunction?: string;
    readonly animationKeyframes?: ReadonlyArray<
      Readonly<Record<string, Readonly<Record<string, string | number>>>>
    >;
    readonly animationDuration?: string;
    readonly animationDelay?: string;
    readonly animationTimingFunction?: string;
    readonly animationFillMode?: "none" | "forwards" | "backwards" | "both";
    readonly animationIterationCount?: number | "infinite";
    readonly animationDirection?: "normal" | "reverse" | "alternate" | "alternate-reverse";
  }
}

/** The style of a view on the web whose `transform` moves on the named spring when it changes. */
export const moves = (spring: Springs.SpringName) => ({
  transitionProperty: "transform",
  ...Springs.css(spring),
});
