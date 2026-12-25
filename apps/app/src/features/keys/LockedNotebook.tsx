import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { StyleSheet, View } from "react-native";

import { NotebookCover } from "../../ui/NotebookCover.tsx";
import { useShort, useVeryShort } from "../../ui/Scene.tsx";
import { WayArt } from "../../ui/WayArt.ts";

/**
 * The student's notebook with a band and a lock around it. The line for the name is empty while it is
 * locked, because the name is encrypted; once it opens, the lock goes and the name stands there. A very
 * short screen has room for it only then: until it opens, the ways to open it matter more.
 */
export function LockedNotebook({
  open = false,
  name,
}: {
  readonly open?: boolean;
  /** Once the open notebook could be read. */
  readonly name?: string | undefined;
}) {
  const low = useShort();
  const gone = useVeryShort();

  if (gone && !open) return null;

  return (
    <View aria-hidden={!open}>
      <NotebookCover
        low={low}
        over={
          open ? null : (
            <>
              <View style={styles.band} />
              <View style={styles.lock}>
                <Drawing xml={WayArt.lock} size={96} />
              </View>
            </>
          )
        }
      >
        <Text variant="subhead" weight="bold" maxFontSizeMultiplier={2}>
          Dieses Studienbuch gehört
        </Text>
        <View style={styles.line}>
          {open && name !== undefined ? (
            <Arrive from="line" duration={480}>
              <Text variant="title1" weight="black" numberOfLines={1}>
                {name}
              </Text>
            </Arrive>
          ) : null}
        </View>
      </NotebookCover>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { height: 42, justifyContent: "flex-end", borderBottomWidth: 3, borderColor: "#203755" },
  band: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 34,
    height: 26,
    backgroundColor: "#FFC531",
  },
  lock: { position: "absolute", left: 0, right: 0, bottom: 8, alignItems: "center" },
});
