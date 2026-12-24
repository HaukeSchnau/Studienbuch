import { useSegments } from "expo-router";
import { useEffect } from "react";

import { CrashReports } from "./CrashReports.ts";

/** Tells the crash reports which route shows, by the names of its files, never its parameters. */
export function useCrashRoute() {
  const segments = useSegments();

  useEffect(() => CrashReports.device.at(segments), [segments]);
}

/** `useCrashRoute` in a component of its own, so a navigation doesn't render the root layout. */
export function CrashRoute() {
  useCrashRoute();

  return null;
}
