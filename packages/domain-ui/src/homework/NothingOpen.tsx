import { Text } from "@stu/ui/Text";
import { StyleSheet } from "react-native";

import { BlueNote } from "./BlueNote.tsx";
import { SunLine } from "./SunLine.tsx";

/** What the blue says on a visit where nothing is open. */
export function NothingOpen({
  ever,
}: {
  /** The student has entered homework before. */
  readonly ever: boolean;
}) {
  return ever ? (
    <SunLine>
      <Text variant="headline" weight="heavy" style={styles.white}>
        Keine Hausaufgaben offen
      </Text>
      <Text variant="subhead" weight="bold" style={styles.white}>
        Genieß die freie Zeit!
      </Text>
    </SunLine>
  ) : (
    <BlueNote title="Noch keine Hausaufgaben" text="Mit dem Plus trägst du die erste ein." />
  );
}

const styles = StyleSheet.create({ white: { color: "#FFFFFF" } });
