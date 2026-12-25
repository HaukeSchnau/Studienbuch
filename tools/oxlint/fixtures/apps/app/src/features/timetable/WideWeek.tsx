import { Dimensions, useWindowDimensions, View } from "react-native";

export function WideWeek() {
  // The text's size and the window's height may come from the window.
  const { fontScale, height } = useWindowDimensions();
  // oxlint-disable-next-line studienbuch/no-window-width -- fixture: the width, taken out by name
  const { width: across } = useWindowDimensions();
  // oxlint-disable-next-line studienbuch/no-window-width -- fixture: the width, read at once
  const wide = useWindowDimensions().width > 768;
  // oxlint-disable-next-line studienbuch/no-window-width -- fixture: the whole window under a name
  const window = Dimensions.get("window");

  return <View style={{ height: height * fontScale, width: wide ? across : window.scale }} />;
}
