import { StyleSheet, View } from "react-native";

import { RisenSheet } from "../../ui/RisenSheet.tsx";
import { OpenLesson } from "./OpenLesson.tsx";
import type { LessonBesideState } from "./useLessonBeside.ts";

/** The sheet of the lesson chosen on the page, over its other half. Place it last on the whole page. */
export function LessonBeside({
  accountId,
  page,
  onLayout,
  lying,
  tallest,
  onHeight,
  close,
  onPulled,
  onGone,
  pageUndoes,
}: LessonBesideState & {
  readonly accountId: string;
  /** `OpenLesson`'s. */
  readonly pageUndoes?: boolean;
}) {
  return (
    <View
      ref={page}
      collapsable={false}
      onLayout={onLayout}
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
    >
      {lying === undefined ? null : (
        <OpenLesson
          key={lying.round}
          accountId={accountId}
          id={lying.id}
          leads="push"
          pageUndoes={pageUndoes}
          sheet={(parts) => (
            <RisenSheet
              // The other half gets a sheet of its own.
              key={lying.place.left > 0 ? "right" : "left"}
              {...parts}
              place={lying.place}
              tallest={tallest}
              replaces={lying.replaces}
              leaves={lying.leaves}
              onHeight={onHeight}
              close={close}
              onPulled={onPulled}
              onClose={onGone}
            />
          )}
        />
      )}
    </View>
  );
}
