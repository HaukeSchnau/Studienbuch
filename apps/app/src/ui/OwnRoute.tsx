import { Stack } from "expo-router";
import type { ComponentProps } from "react";

import { OnSecondPage } from "./OnSecondPage.ts";

/**
 * `Stack.Screen` for a page that sets its route's options itself. Beside a list the route is the list's,
 * which keeps its own.
 */
export const OwnRoute = (props: ComponentProps<typeof Stack.Screen>) =>
  OnSecondPage.use() === undefined ? <Stack.Screen {...props} /> : null;
