import { StyleSheet, Text, View } from "react-native";

export function Heading() {
  return (
    <View tabIndex={-1} style={styles.focusable}>
      <Text>Meine Woche</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // oxlint-disable-next-line studienbuch/no-hidden-focus-ring -- fixture: a title that takes the focus unseen
  focusable: { outlineStyle: "solid", outlineWidth: 0 },
});
