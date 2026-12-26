import { useAtomValue } from "@effect/atom-react";
import { useTicks } from "@stu/domain-ui/homework/useHomeworkList";
import { LessonSticker } from "@stu/domain-ui/subject/LessonSticker";
import { LessonSheet } from "@stu/domain-ui/timetable/LessonSheet";
import { Button } from "@stu/ui/Button";
import { Landed } from "@stu/ui/Flier";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { type Href, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import type { HeadedSheetProps } from "../../ui/HeadedSheet.tsx";
import { Links } from "../../ui/Links.ts";
import { HomeworkRoutes } from "../homework/HomeworkRoutes.ts";
import { UndoPill } from "../homework/HomeworkUndo.tsx";
import { useToggle } from "../homework/useToggle.ts";
import { LessonFlight } from "./LessonFlight.ts";
import { LessonState } from "./LessonState.ts";

export interface OpenLessonProps {
  readonly accountId: string;
  readonly id: string;
  /** The sheet around it, over the page or beside what was tapped. */
  readonly sheet: (parts: Omit<HeadedSheetProps, "onClose">) => ReactNode;
  /**
   * What "Hausaufgabe eintragen" and a homework row do with it: they take its place, so one sheet shows at
   * a time, or lie over it, and back leads to it.
   */
  readonly leads: "replace" | "push";
  /** The page beside it has a "Rückgängig" of its own (`HomeworkUndo`). */
  readonly pageUndoes?: boolean | undefined;
}

/** A lesson in its sheet, whose sticker flies into the sheet's head. */
export function OpenLesson({
  accountId,
  id,
  sheet: around,
  leads,
  pageUndoes = false,
}: OpenLessonProps) {
  const router = useRouter();
  const sheet = useAtomValue(LessonState.sheet({ accountId, id }));
  const { tick, layer } = useTicks({ onToggle: useToggle(accountId), onFeel: useHaptics() });
  const { trip, state, known, ...flight } = LessonFlight.useLessonTrip(id);
  const go = (to: Href) => router[leads](to);

  const lesson =
    sheet._tag === "Lesson" ? sheet.detail : sheet._tag === "Reading" ? known : undefined;

  return around({
    ...flight,
    label: sheet._tag === "Lesson" ? sheet.detail.subject : "Stunde",
    head:
      lesson === undefined ? null : (
        <Landed trip={trip} state={state}>
          <LessonSticker
            mark={lesson.mark}
            off={lesson.off !== undefined}
            size={Tokens.layout.sheetHead.size}
          />
        </Landed>
      ),
    children: (close) =>
      LessonState.Sheet.$match(sheet, {
        // A way out only: an empty sheet would trap the focus on nothing.
        Reading: () => (
          <View style={styles.reading}>
            <Button small kind="secondary" label="Schließen" onPress={close} />
          </View>
        ),
        Gone: () => <Gone onClose={close} />,
        Lesson: ({ detail, homework, add, report }) => (
          <>
            {" "}
            <LessonSheet
              lesson={detail}
              homework={homework}
              // Over the page the sheet takes the focus itself.
              focuses={leads === "push"}
              onTick={tick}
              undo={pageUndoes ? undefined : <UndoPill accountId={accountId} />}
              onOpenHomework={(homeworkId) => go(HomeworkRoutes.detail(homeworkId))}
              onAdd={
                add === undefined
                  ? undefined
                  : () => go(HomeworkRoutes.addFor(add.courseId, add.givenOn))
              }
              report={Links.press(report)}
              onClose={close}
            />
            {layer}
          </>
        ),
      }),
  });
}

function Gone({ onClose }: { readonly onClose: () => void }) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.gone}>
      <Text variant="headline" weight="bold">
        Diese Stunde steht nicht mehr im Plan
      </Text>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        Vielleicht hat die Schule den Plan geändert.
      </Text>
      <View style={styles.close}>
        <Button small kind="secondary" label="Schließen" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // About as tall as an ordinary lesson, so the sheet hardly grows once it is read.
  reading: { minHeight: 380, alignItems: "flex-end" },
  gone: { gap: Tokens.space.sm },
  close: { alignItems: "flex-end", marginTop: Tokens.space.sm },
});
