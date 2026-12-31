import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { BackHandler } from "react-native";

/**
 * useWayBack.web.ts on the phones, which have no Escape key: while there is something to `leave`,
 * Android's way back does that first.
 */
export function useWayBack(leave?: () => void) {
  const back = useStableCallback(() => leave?.());
  const leaves = leave !== undefined;

  useFocusEffect(
    useCallback(() => {
      if (!leaves) return undefined;

      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        back();

        return true;
      });

      return () => listener.remove();
    }, [leaves, back]),
  );

  return { remember: useStableCallback(() => undefined), back };
}
