import { useNavigation } from "expo-router";
import { useLayoutEffect } from "react";
import { Platform } from "react-native";

/**
 * Hides iOS's header while a scene that brings its own way back stands on a page that has one. The page
 * gets it back when the scene goes, which `Stack.Screen` wouldn't do.
 */
export function OwnWayBack() {
  useOwnWayBack();

  return null;
}

/** What `OwnWayBack` does. */
export function useOwnWayBack() {
  const navigation = useNavigation();

  useLayoutEffect(() => {
    if (Platform.OS !== "ios") return;

    navigation.setOptions({ headerShown: false });

    return () => navigation.setOptions({ headerShown: true });
  }, [navigation]);
}
