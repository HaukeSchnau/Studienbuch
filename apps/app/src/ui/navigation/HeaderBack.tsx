import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Theme } from "@stu/ui/Theme";
import { type Href, Stack, useNavigation, useRoute, useRouter } from "expo-router";
import { Platform } from "react-native";

import { Navigate } from "./Navigate.ts";

/**
 * iOS's header has a back button only above another screen of the same stack, so the first screen
 * of a group, as Geräte und Schlüssel above the tabs, brings its own. Without a screen before it,
 * as after a deep link, it leads to `to`.
 */
export function HeaderBack({ to }: { readonly to: Href }) {
  const { color } = Theme.useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const route = useRoute();
  const firstInStack = navigation.getState()?.routes[0]?.key === route.key;

  if (Platform.OS !== "ios" || !firstInStack) return null;

  return (
    <Stack.Screen
      options={{
        headerLeft: () => (
          <Press
            accessibilityRole="button"
            accessibilityLabel="Zurück"
            hitSlop={12}
            onPress={() => Navigate.back(router, to)}
          >
            <Icon name="back" color={color.accent} size={28} />
          </Press>
        ),
      }}
    />
  );
}
