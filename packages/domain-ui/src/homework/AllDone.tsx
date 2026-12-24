import { Pop } from "@stu/ui/Pop";
import { Text } from "@stu/ui/Text";
import { StyleSheet } from "react-native";

import { SunLine } from "./SunLine.tsx";
import { useCelebration } from "./useCelebration.ts";
import type { From } from "./useHomeworkList.tsx";

/** What the blue says as the last open homework is done. */
export function AllDone({
  onArrive,
}: {
  /** The student did the last one here: called once, with the view to throw confetti from. */
  readonly onArrive: ((from: From) => void) | undefined;
}) {
  const line = useCelebration(onArrive);

  return (
    <Pop>
      <SunLine ref={line}>
        <Text variant="title3" weight="heavy" style={styles.white}>
          {"Alles erledigt.\nDer Nachmittag gehört dir."}
        </Text>
      </SunLine>
    </Pop>
  );
}

const styles = StyleSheet.create({ white: { color: "#FFFFFF" } });
