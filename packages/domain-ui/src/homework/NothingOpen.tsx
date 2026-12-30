import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { useLargeText } from "@stu/ui/useLargeText";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { BlueNote } from "./BlueNote.tsx";
import { HomeworkArt } from "./HomeworkArt.ts";

/** What the blue says as the last open homework is done. */
export function AllDone({
  evening,
  arrives,
}: {
  readonly evening: boolean;
  /** It is new in front of the student, so VoiceOver says it, once. */
  readonly arrives: boolean;
}) {
  const words = `Alles erledigt.\nDer ${evening ? "Abend" : "Nachmittag"} gehört dir.`;

  // iOS knows no live region.
  useAnnounceStatus(arrives ? words : undefined);

  return (
    <Arrive from="small" duration={460}>
      <SunLine>
        <Text variant="title3" weight="heavy" style={styles.white}>
          {words}
        </Text>
      </SunLine>
    </Arrive>
  );
}

/** What homework says before the first entry, on its page beside the backpack (`FirstHomework`). */
export const never = {
  title: "Noch keine Hausaufgaben",
  text: "Mit dem Plus trägst du die erste ein.",
};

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
    <BlueNote {...never} />
  );
}

/** At large text the words take the whole width below the sun. */
function SunLine({ children }: { readonly children: ReactNode }) {
  const large = useLargeText();

  return (
    <View accessibilityLiveRegion="polite" style={[styles.line, large ? null : styles.beside]}>
      <Drawing xml={HomeworkArt.sun} size={64} />
      <View style={[styles.words, large ? null : styles.fill]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.lg,
    paddingHorizontal: Tokens.layout.margin,
  },
  beside: { flexDirection: "row", alignItems: "center" },
  words: { gap: Tokens.space.xxs },
  fill: { flex: 1 },
  white: { color: "#FFFFFF" },
});
