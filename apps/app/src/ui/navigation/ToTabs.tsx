import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect, useRouter } from "expo-router";

/**
 * Leads to the tabs on their Übersicht: the ones open below this screen, or new ones where none are, as
 * after a deep link. A `Redirect` would put new ones above the open ones, and going back would lead
 * from the Übersicht to the Übersicht. It stands beside what the page showed, which may slide away.
 */
export function ToTabs() {
  useToTabs();

  return null;
}

/** `ToTabs`, once the screen has the focus. */
export function useToTabs() {
  const router = useRouter();

  useFocusEffect(useStableCallback(() => router.dismissTo("/")));
}
