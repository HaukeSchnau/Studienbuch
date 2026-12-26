import { useNavigation } from "expo-router";
import { useEffect, useRef } from "react";

/**
 * Whether this screen is still open, asked when called: mounted, and the focused route. The app lock
 * unmounts every route without a navigation, and `isFocused` of an unmounted one keeps its last
 * answer.
 */
export function useIsOpen() {
  const navigation = useNavigation();
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  return () => mounted.current && navigation.isFocused();
}
