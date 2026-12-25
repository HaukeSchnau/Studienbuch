import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Notebook } from "@stu/core";
import { HomeworkDetail } from "@stu/domain-ui/homework/HomeworkDetail";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkNote } from "@stu/domain-ui/homework/HomeworkNote";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import { sheetWidth } from "@stu/domain-ui/homework/HomeworkSheet";
import { PagePhotos } from "@stu/domain-ui/homework/PagePhotos";
import { Button } from "@stu/ui/Button";
import { PageBar } from "@stu/ui/PageBar";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { heroTop } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useKept } from "../../ui/useKept.ts";
import { useWindowInsets } from "../../ui/useWindowInsets.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { usePhotos } from "./usePhotos.ts";
import { useSheetExit } from "./useSheetExit.ts";
import { useToggle } from "./useToggle.ts";

/**
 * One homework's page, opened from a card or a row: the homework as a sheet of paper on the panel's
 * blue, to mark done, edit or delete.
 */
export function HomeworkDetailScreen() {
  const { color } = Theme.useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();

  return (
    <View style={[styles.screen, { backgroundColor: color.panel }]}>
      <TopStatusBar style="light" />
      {Option.match(KeysState.useAccountId(), {
        onNone: () => null,
        onSome: (accountId) => <AccountDetail accountId={accountId} id={id} />,
      })}
    </View>
  );
}

function AccountDetail({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const status = useAtomValue(HomeworkState.screen(accountId));

  return Option.isNone(status) ? null : (
    <Page accountId={accountId} id={id} screen={status.value} />
  );
}

function Page({
  accountId,
  id,
  screen,
}: {
  readonly accountId: string;
  readonly id: string;
  readonly screen: HomeworkState.Screen;
}) {
  const { today, locked, readable, offline, reading } = screen;
  const { color, subject } = Theme.useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const onFeel = useHaptics();
  const toggle = useToggle(accountId);
  const remove = useAtomSet(HomeworkState.remove(accountId));
  // No new question while the notebook is locked, and on the web an open one closes.
  const confirm = useConfirm(readable);
  const back = () => Navigate.back(router, HomeworkRoutes.list);
  const homework = HomeworkState.known(screen)?.find((each) => each.id === id);
  // Its photos fall with the sheet of a deleted one, which the list no longer has.
  const lying = useKept(Option.fromUndefinedOr(homework));

  const exit = useSheetExit({
    back,
    shown: { readable, done: homework?.doneOn !== undefined },
    reader: useAtomValue(screenReaderOn),
  });

  const detail =
    exit.falling ?? (homework === undefined ? undefined : HomeworkItem.detail(homework, today));

  const notebook = Option.map(reading, (value) => value.notebook);

  const isHeld = useStableCallback(() => homework !== undefined);

  const askToDelete = async (shown: HomeworkItem.Detail) => {
    exit.stay();

    const answer = await confirm.ask(deleteQuestion);

    // The phones' alert stays open when the notebook locks behind it.
    if (answer !== "proceed" || Option.isNone(notebook) || !isHeld()) return;

    onFeel("firm");
    exit.fall(shown);
    lying.keep();
    remove({ notebook: notebook.value, id });
  };

  const onMark = (done: boolean) => {
    toggle(id, done);
    exit.marked(done);
  };

  const allHomework = {
    label: "Alle Hausaufgaben",
    onPress: () => router.replace(HomeworkRoutes.list),
  };

  // The note on a refused change or on a replaced version already says that the homework is gone.
  const said = Option.exists(
    reading,
    ({ refusals, replaced }) =>
      refusals.some((each) => RefusedEntries.isAbout(each, id)) ||
      replaced.some(({ key }) => key.id === id),
  );

  const sheet: ReactNode = locked ? (
    <HomeworkNote {...HomeworkItem.locked} />
  ) : !readable || Option.isNone(reading) ? null : detail === undefined ? (
    said ? (
      <View style={styles.way}>
        <Button small kind="quiet" {...allHomework} />
      </View>
    ) : (
      <HomeworkNote
        title="Diese Hausaufgabe gibt es nicht mehr"
        text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
        way={allHomework}
      />
    )
  ) : (
    <HomeworkDetail
      detail={detail}
      onMark={onMark}
      onFeel={onFeel}
      onDelete={() => void askToDelete(detail)}
      falls={exit.falling !== undefined}
      onGone={exit.onGone}
    >
      {Option.isNone(lying.value) || Option.isNone(notebook) ? null : (
        <Photos
          accountId={accountId}
          notebook={notebook.value}
          homework={lying.value.value}
          clip={subject[detail.mark.slot].text}
          ask={async (question) => (await confirm.ask(question)) === "proceed" && isHeld()}
        />
      )}
    </HomeworkDetail>
  );

  return (
    <>
      <ScrollView
        style={styles.screen}
        // On iOS the content then ends above the tab bar, and starts below the status bar.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          { paddingTop: heroTop(insets.top, Tokens.space.lg) },
        ]}
      >
        <View style={styles.column}>
          <View style={styles.bar}>
            <PageBar
              color={white}
              onBack={back}
              action={
                homework === undefined || exit.falling !== undefined
                  ? undefined
                  : {
                      label: "Bearbeiten",
                      icon: "edit",
                      onPress: () => router.push(HomeworkRoutes.edit(id)),
                    }
              }
            />
          </View>
          <View style={styles.notes}>
            <OfflineChip offline={offline} />
            {Option.match(reading, {
              // A locked device may hold no reading yet, as before the notebook row arrived.
              onNone: () => null,
              onSome: (value) => <HomeworkRefusals accountId={accountId} reading={value} />,
            })}
          </View>
          <View style={styles.sheet}>{sheet}</View>
        </View>
      </ScrollView>
      {/* The white sheet scrolls under the status bar, whose words are white. */}
      <View style={[styles.statusStrip, { height: insets.top, backgroundColor: color.panel }]} />
      {confirm.dialog}
    </>
  );
}

/** The homework's photos, and the way to another. */
function Photos({
  accountId,
  notebook,
  homework: { id, photos: refs },
  clip,
  ask,
}: {
  readonly accountId: string;
  readonly notebook: Notebook.Id;
  readonly homework: HomeworkState.Stored;
  readonly clip: string;
  /** Whether the student said yes, with the homework still there. */
  readonly ask: (question: Question) => Promise<boolean>;
}) {
  const insets = useWindowInsets();
  const onFeel = useHaptics();
  const photos = usePhotos({ accountId, place: { notebook, id }, refs });
  const send = useAtomSet(HomeworkPhotos.remove(accountId));
  const remove = (blob: string) => send({ notebook, id, blob });

  const removeUnseen = async (blob: string) => {
    if (!(await ask(removeQuestion))) return;

    onFeel("firm");
    remove(blob);
  };

  return (
    <PagePhotos
      {...photos}
      clip={clip}
      insets={insets}
      onRemove={remove}
      onRemoveUnseen={(blob) => void removeUnseen(blob)}
      onFeel={onFeel}
    />
  );
}

// It names no homework: the student is on its page, and the phones' system alert, which the app
// can't close, would otherwise keep its title on screen after the notebook locks.
const deleteQuestion: Question = {
  title: "Hausaufgabe löschen?",
  paragraphs: ["Sie verschwindet auf allen deinen Geräten."],
  proceed: "Löschen",
};

const removeQuestion: Question = {
  title: HomeworkPhoto.removal.title,
  paragraphs: [HomeworkPhoto.removal.text],
  proceed: HomeworkPhoto.removal.proceed,
};

// The blue is dark in both schemes, so its text is white.
const white = "#FFFFFF";

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: Tokens.space.xxl, overflow: "hidden" },
  column: {
    width: "100%",
    maxWidth: sheetWidth + 2 * Tokens.layout.margin,
    alignSelf: "center",
    paddingHorizontal: Tokens.layout.margin,
  },
  bar: { flexDirection: "row" },
  notes: { gap: Tokens.space.lg },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, pointerEvents: "none" },
  sheet: { marginTop: Tokens.space.md },
  way: { alignItems: "flex-start" },
});
