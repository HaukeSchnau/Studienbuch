import { TextInput, View } from "react-native";

export function SearchField({ focused }: { readonly focused: boolean }) {
  return (
    <View style={{ boxShadow: focused ? "0 0 0 3px blue" : "none" }}>
      <TextInput
        style={[
          { color: "black" },
          // oxlint-disable-next-line studienbuch/no-shadow-on-text-input -- fixture: the ring on the input itself
          focused ? { boxShadow: "0 0 0 3px blue" } : null,
        ]}
      />
    </View>
  );
}
