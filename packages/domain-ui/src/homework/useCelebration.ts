import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

import type { From } from "./useHomeworkList.tsx";

/** Runs `celebrate` once, as the view with the answered ref mounts, if there is something to celebrate. */
export function useCelebration(celebrate: ((from: From) => void) | undefined) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const once = useRef(celebrate);

  useEffect(() => {
    const run = once.current;

    once.current = undefined;
    run?.(ref);
  }, []);

  return ref;
}
