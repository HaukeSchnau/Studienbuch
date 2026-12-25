import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "expo-router";

import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";

/** Whether the student sees this screen: no other screen is in front of it, and no other app. */
export function useInFront() {
  const focused = useIsFocused();
  const foreground = useAtomValue(AppLifecycle.inFront);

  return focused && foreground;
}
