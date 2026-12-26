import { useAtomValue } from "@effect/atom-react";
import { LessonSticker } from "@stu/domain-ui/subject/LessonSticker";
import { LessonSheet } from "@stu/domain-ui/timetable/LessonSheet";
import { useTicks } from "@stu/domain-ui/homework/useHomeworkList";
import { Button } from "@stu/ui/Button";
import { Landed } from "@stu/ui/Flier";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HeadedSheet } from "../../ui/HeadedSheet.tsx";
import { Links } from "../../ui/Links.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { HomeworkRoutes } from "../homework/HomeworkRoutes.ts";
import { UndoPill } from "../homework/HomeworkUndo.tsx";
import { useToggle } from "../homework/useToggle.ts";
import { KeysState } from "../keys/KeysState.ts";
import { LessonFlight } from "./LessonFlight.ts";
import { LessonState } from "./LessonState.ts";

/**
 * The lesson sheet, opened from a lesson on the Übersicht or in Meine Woche, whose sticker flies into
 * its head: the system's sheet on the phones, our dialog on the wide web. "Hausaufgabe eintragen" and a
 * homework row take its place, so one sheet shows at a time and back leads to the tab it opened from.
 */
export function LessonSheetScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountLesson accountId={accountId} id={id} />,
  });
}

function AccountLesson({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const router = useRouter();
  const navigation = useNavigation();
  const sheet = useAtomValue(LessonState.sheet({ accountId, id }));
  const { tick, layer } = useTicks({ onToggle: useToggle(accountId), onFeel: useHaptics() });
  const { trip, state, known, ...flight } = LessonFlight.useLessonTrip(id);

  const lesson =
    sheet._tag === "Lesson" ? sheet.detail : sheet._tag === "Reading" ? known : undefined;

  return (
    <HeadedSheet
      {...flight}
      label={sheet._tag === "Lesson" ? sheet.detail.subject : "Stunde"}
      onClose={() => {
        // The sheet waits a moment for its sticker, and another way back may have come first.
        if (navigation.isFocused()) Navigate.back(router, "/");
      }}
      head={
        lesson === undefined ? null : (
          <Landed trip={trip} state={state}>
            <LessonSticker
              mark={lesson.mark}
              off={lesson.off !== undefined}
              size={Tokens.layout.sheetHead.size}
            />
          </Landed>
        )
      }
    >
      {(close) =>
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
              <LessonSheet
                lesson={detail}
                homework={homework}
                onTick={tick}
                undo={<UndoPill accountId={accountId} />}
                onOpenHomework={(homeworkId) => router.replace(HomeworkRoutes.detail(homeworkId))}
                onAdd={
                  add === undefined
                    ? undefined
                    : () => router.replace(HomeworkRoutes.addFor(add.courseId, add.givenOn))
                }
                report={Links.press(report)}
                onClose={close}
              />
              {layer}
            </>
          ),
        })
      }
    </HeadedSheet>
  );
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
