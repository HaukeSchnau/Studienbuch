import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { BlueNote } from "./BlueNote.tsx";
import { HomeworkArt } from "./HomeworkArt.ts";

/** What the blue says as the last open homework is done. */
export function AllDone() {
  return (
    <Arrive from="small" duration={460}>
      <SunLine>
        <Text variant="title3" weight="heavy" style={styles.white}>
          {"Alles erledigt.\nDer Nachmittag gehört dir."}
        </Text>
      </SunLine>
    </Arrive>
  );
}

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

function SunLine({ children }: { readonly children: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.line}>
      <Drawing xml={HomeworkArt.sun} size={64} />
      <View style={styles.words}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.lg,
    paddingHorizontal: Tokens.layout.margin,
  },
  words: { flex: 1, gap: Tokens.space.xxs },
  white: { color: "#FFFFFF" },
});
