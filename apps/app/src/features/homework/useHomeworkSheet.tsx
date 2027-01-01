import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Notebook } from "@stu/core";
import { type Beside, HomeworkDetail } from "@stu/domain-ui/homework/HomeworkDetail";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkNote } from "@stu/domain-ui/homework/HomeworkNote";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import { PagePhotos } from "@stu/domain-ui/homework/PagePhotos";
import { Button } from "@stu/ui/Button";
import { Theme } from "@stu/ui/Theme";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useKept } from "../../ui/useKept.ts";
import { useWindowInsets } from "../../ui/useWindowInsets.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { usePhotoInHand } from "./usePhotoInHand.ts";
import { usePhotos } from "./usePhotos.ts";
import { type SheetExit, useSheetExit } from "./useSheetExit.ts";
import { useToggle } from "./useToggle.ts";

export interface HomeworkSheetInput extends Pick<SheetExit, "back"> {
  readonly accountId: string;
  readonly id: string;
  readonly screen: HomeworkState.Screen;
  /** The list stands beside the sheet, which then has its pencil on itself. */
  readonly beside?:
    | (NonNullable<SheetExit["beside"]> & Pick<Beside, "height" | "focuses">)
    | undefined;
}

/**
 * One homework as its sheet of paper, to mark done, edit or delete, for a page of its own or beside the
 * list. Draw `dialog` over the page. Give what holds it a key by the homework's id.
 */
export function useHomeworkSheet({ accountId, id, screen, back, beside }: HomeworkSheetInput) {
  const { today, locked, readable, reading } = screen;
  const { subject } = Theme.useTheme();
  const router = useRouter();
  const onFeel = useHaptics();
  const toggle = useToggle(accountId);
  const remove = useAtomSet(HomeworkState.remove(accountId));
  // No new question while the notebook is locked, and on the web an open one closes.
  const confirm = useConfirm(readable);
  const homework = HomeworkState.known(screen)?.find((each) => each.id === id);
  // Its photos fall with the sheet of a deleted one, which the list no longer has.
  const lying = useKept(Option.fromUndefinedOr(homework));

  const exit = useSheetExit({
    back,
    shown: { readable, done: homework?.doneOn !== undefined },
    reader: useAtomValue(screenReaderOn),
    beside,
  });

  const detail =
    exit.falling ?? (homework === undefined ? undefined : HomeworkItem.detail(homework, today));

  const notebook = Option.map(reading, (value) => value.notebook);

  const isHeld = useStableCallback(() => homework !== undefined);

  const askToDelete = async (shown: HomeworkItem.Detail, seen: HomeworkState.Stored) => {
    exit.stay();

    const answer = await confirm.ask(deleteQuestion);

    // The phones' alert stays open when the notebook locks behind it.
    if (answer !== "proceed" || Option.isNone(notebook) || !isHeld()) return;

    onFeel("firm");
    exit.fall(shown);
    lying.keep();
    remove({ notebook: notebook.value, id, seen });
  };

  const onMark = (done: boolean) => {
    toggle(id, done);
    exit.marked(done);
  };

  // Beside the list, all of them stand there.
  const allHomework =
    beside === undefined
      ? { label: "Alle Hausaufgaben", onPress: () => router.replace(HomeworkRoutes.list) }
      : undefined;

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
      allHomework === undefined ? null : (
        <View style={styles.way}>
          <Button small kind="quiet" {...allHomework} />
        </View>
      )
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
      onDelete={() => {
        if (homework !== undefined) void askToDelete(detail, homework);
      }}
      leaves={exit.leaves}
      onGone={exit.onGone}
      beside={
        beside === undefined
          ? undefined
          : {
              onEdit: () => router.push(HomeworkRoutes.editBeside(id)),
              height: beside.height,
              focuses: beside.focuses,
            }
      }
    >
      {Option.isNone(lying.value) || Option.isNone(notebook) ? null : (
        <Photos
          accountId={accountId}
          notebook={notebook.value}
          homework={lying.value.value}
          page={beside === undefined ? "Own" : "Beside"}
          clip={subject[detail.mark.slot].text}
          ask={async (question) => (await confirm.ask(question)) === "proceed" && isHeld()}
        />
      )}
    </HomeworkDetail>
  );

  return {
    sheet,
    dialog: confirm.dialog,
    /** Whether it is there to be edited. */
    editable: homework !== undefined && exit.falling === undefined,
  };
}

/** The homework's photos, and the way to another. */
function Photos({
  accountId,
  notebook,
  homework: { id, photos: refs },
  page,
  clip,
  ask,
}: {
  readonly accountId: string;
  readonly notebook: Notebook.Id;
  readonly homework: HomeworkState.Stored;
  readonly page: HomeworkPhotos.InHand["page"];
  readonly clip: string;
  /** Whether the student said yes, with the homework still there. */
  readonly ask: (question: Question) => Promise<boolean>;
}) {
  const insets = useWindowInsets();
  const onFeel = useHaptics();
  const photos = usePhotos({ accountId, place: { notebook, id }, refs });
  const send = useAtomSet(HomeworkPhotos.remove(accountId));
  const hand = usePhotoInHand(id, page);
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
      hand={hand}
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

const styles = StyleSheet.create({
  way: { alignItems: "flex-start" },
});
