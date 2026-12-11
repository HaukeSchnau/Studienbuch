import { requireNativeView } from "expo";
import { StyleSheet } from "react-native";

const Native = requireNativeView<{ readonly token: number; readonly style: object }>("AppCover");

/**
 * A mark that draws nothing. Rendered beside what the app shows with a new `token` for each
 * return to the screen, it tells modules/app-cover when the views of that return are mounted, so
 * the cover lifts only then.
 */
export function CoverMark({ token }: { readonly token: number }) {
  return <Native token={token} style={styles.mark} />;
}

const styles = StyleSheet.create({ mark: { position: "absolute", width: 0, height: 0 } });
