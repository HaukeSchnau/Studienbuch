import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { Stack } from "expo-router";
import type { ComponentProps, ReactNode } from "react";

type Options = NonNullable<ComponentProps<typeof Stack>["screenOptions"]>;

export interface AppStackProps {
  /** Options every screen of the stack shares. */
  readonly screenOptions: Exclude<Options, (...args: never) => object>;
  readonly children?: ReactNode;
}

/**
 * expo-router's Stack for the app's layouts, whose `Stack.Screen` goes inside. With reduced motion a
 * page or a sheet is there at once: neither iOS nor react-native-screens drops the slide by itself.
 */
export function AppStack({ screenOptions, children }: AppStackProps) {
  const still = useReducedMotion();

  return (
    <Stack screenOptions={still ? { ...screenOptions, animation: "none" } : screenOptions}>
      {children}
    </Stack>
  );
}
