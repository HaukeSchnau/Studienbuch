import { Platform, StyleSheet, View } from "react-native";

import { SignedIn } from "../../features/account/AccountGates.tsx";
import { AppStack } from "../../ui/navigation/AppStack.tsx";

// The notebook's key screens, for a signed-in device. Each draws its own title; on iOS the
// header only adds a back button above it, as on the sign-in screens. They sit outside the tabs, so
// they bring their own main landmark for the web.
export default function KeysLayout() {
  return (
    <SignedIn>
      <View role="main" style={styles.main}>
        <AppStack
          screenOptions={{
            headerShown: Platform.OS === "ios",
            headerTransparent: true,
            headerTitle: "",
            headerBackButtonDisplayMode: "minimal",
          }}
        />
      </View>
    </SignedIn>
  );
}

const styles = StyleSheet.create({ main: { flex: 1 } });
