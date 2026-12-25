import { useStableCallback } from "@stu/ui/useStableCallback";
import { type Href, useFocusEffect, useNavigation, useRouter } from "expo-router";
import { StackActions } from "expo-router/react-navigation";

/**
 * Leaves a part of the app for `href`, with every screen under this one. A `Redirect` replaces only
 * this one, and a gated screen left under it sends whoever goes back straight here again. For a
 * layout of the root stack.
 */
export function Leave({ href }: { readonly href: Href }) {
  useLeave(href);

  return null;
}

/** `Leave`, once the screen has the focus. */
export function useLeave(href: Href) {
  const navigation = useNavigation();
  const router = useRouter();

  useFocusEffect(
    useStableCallback(() => {
      if ((navigation.getState()?.index ?? 0) > 0) navigation.dispatch(StackActions.popToTop());

      router.replace(href);
    }),
  );
}
