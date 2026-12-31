import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { Stack } from "expo-router";
import { Children, type ComponentProps, isValidElement, type ReactNode } from "react";

import { useUnderneath } from "./useUnderneath.ts";

type StackProps = ComponentProps<typeof Stack>;

type Options = NonNullable<StackProps["screenOptions"]>;

type Layout = Extract<NonNullable<StackProps["screenLayout"]>, (...args: never) => ReactNode>;

export interface AppStackProps {
  /** Options every screen of the stack shares. */
  readonly screenOptions: Exclude<Options, (...args: never) => object>;
  readonly children?: ReactNode;
}

/**
 * expo-router's Stack for the app's layouts, whose `Stack.Screen` goes inside. With reduced motion a
 * page or a sheet is there at once: neither iOS nor react-native-screens drops the slide by itself.
 * A page that another one covers from the start builds after it (`useUnderneath`).
 */
export function AppStack({ screenOptions, children }: AppStackProps) {
  const still = useReducedMotion();
  const sheets = sheetsOf(children);

  return (
    <Stack
      screenOptions={still ? { ...screenOptions, animation: "none" } : screenOptions}
      screenLayout={(screen) => <Screen {...screen} sheets={sheets} />}
    >
      {children}
    </Stack>
  );
}

/** The part of a stack's state that says what lies above a page. */
interface Shown {
  readonly routes: ReadonlyArray<{ readonly key: string; readonly name: string }>;
  readonly index: number;
}

function Screen({
  navigation,
  route,
  sheets,
  children,
}: Parameters<Layout>[0] & { readonly sheets: ReadonlySet<string> }) {
  const builds = useUnderneath(navigation, () => {
    const { routes, index }: Shown = navigation.getState();
    const above = routes.slice(routes.findIndex((each) => each.key === route.key) + 1, index + 1);

    return above.some(({ name }) => !sheets.has(name));
  });

  return builds ? children : null;
}

/** The screens of a stack that leave the one below in view. */
const sheetsOf = (screens: ReactNode): ReadonlySet<string> =>
  new Set(
    Children.toArray(screens).flatMap((screen) =>
      isValidElement<{ readonly name?: string; readonly options?: AppStackProps["screenOptions"] }>(
        screen,
      ) &&
      screen.props.options?.presentation !== undefined &&
      screen.props.name !== undefined
        ? [screen.props.name]
        : [],
    ),
  );
