import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime, Notebook } from "@stu/core";
import {
  type Change,
  HomeworkDue,
  HomeworkForm,
  NoCourses,
} from "@stu/domain-ui/homework/HomeworkForm";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { useHomeworkForm } from "@stu/domain-ui/homework/useHomeworkForm";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useRoomToPin } from "../../ui/useRoomToPin.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { useWhen } from "../../ui/useWhen.ts";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkSheetState } from "./HomeworkSheetState.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { useEntered } from "../../ui/useEntered.ts";

/**
 * The add sheet, and with an id the same sheet to edit (D69). What the student writes stays in a draft
 * until it is saved, or "Verwerfen" or an edit's "Abbrechen" drops it, so a sheet closed by mistake or
 * an app the system ended opens again as it was.
 */
export function HomeworkSheetScreen() {
  const { id, ...params } = useLocalSearchParams<{
    id?: string;
    courseId?: string;
    givenOn?: string;
  }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSheet accountId={accountId} id={id} params={params} />,
  });
}

function AccountSheet({
  accountId,
  id,
  params,
}: {
  readonly accountId: string;
  readonly id: string | undefined;
  readonly params: HomeworkInput.Params;
}) {
  const router = useRouter();
  const key = HomeworkInput.draftKey(id, params);
  const sheet = { accountId, id, courseId: params.courseId, givenOn: params.givenOn };
  const status = useAtomValue(HomeworkState.screen(accountId));
  const offered = useAtomValue(HomeworkSheetState.offer(sheet));
  const [draft, setDraft] = useAtom(HomeworkSheetState.touched(sheet));
  const reset = useAtomSet(HomeworkState.save(accountId));
  const running = useRunning(HomeworkState.save(accountId));
  const discard = useAtomSet(HomeworkState.discard(accountId));

  // An edit ends on the homework's page, also when the sheet was opened by its address.
  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);

    if (id === undefined) Navigate.back(router, HomeworkRoutes.list);
    else router.dismissTo(HomeworkRoutes.detail(id));
  };

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  // Gone, as when another device deleted it. Its edit draft would never be read again.
  const gone =
    id !== undefined && Option.exists(reading, (r) => !r.homework.some((each) => each.id === id));

  useWhen(gone, () => discard(key));

  const label = id === undefined ? "Hausaufgabe hinzufügen" : "Hausaufgabe bearbeiten";
  const heading = id === undefined ? "Hausaufgabe" : "Bearbeiten";

  const wayOut = (content: ReactNode) => (
    <Sheet
      label={label}
      onClose={close}
      footer={<Button block large label="Schließen" onPress={close} />}
    >
      {content}
    </Sheet>
  );

  // Opened by its address on a device without the notebook's key, as after a reload.
  if (Option.exists(status, (current) => current.locked)) {
    return wayOut(<Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />);
  }

  // Nothing for the moment until the draft is read, so the sheet opens at its full height.
  if (Option.isSome(reading) && (Option.isNone(offered) || AsyncResult.isInitial(draft)))
    return null;

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (
    Option.isNone(status) ||
    Option.isNone(reading) ||
    Option.isNone(offered) ||
    !AsyncResult.isSuccess(draft)
  ) {
    return wayOut(null);
  }

  const { today } = status.value;
  const { notebook } = reading.value;
  const stored = reading.value.homework.find((each) => each.id === id);

  if (id !== undefined && stored === undefined) {
    return wayOut(
      <Notice
        title="Diese Hausaufgabe gibt es nicht mehr"
        text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
      />,
    );
  }

  return (
    <Entry
      accountId={accountId}
      label={label}
      heading={heading}
      draftKey={key}
      today={today}
      notebook={notebook}
      id={id}
      current={stored}
      offer={offered.value}
      draft={draft.value}
      setTouched={setDraft}
      onClosed={close}
    />
  );
}

/** The sheet once all of it is read. */
function Entry({
  accountId,
  label,
  heading,
  draftKey,
  today,
  notebook,
  id,
  current,
  offer,
  draft,
  setTouched,
  onClosed,
}: {
  readonly accountId: string;
  readonly label: string;
  readonly heading: string;
  readonly draftKey: string;
  readonly today: CivilTime.PlainDate;
  readonly notebook: Notebook.Id;
  readonly id: string | undefined;
  /** The homework being edited, `undefined` for a new one. */
  readonly current: HomeworkInput.Current | undefined;
  readonly offer: HomeworkInput.Offer;
  /** What the student touched. */
  readonly draft: HomeworkInput.Draft;
  readonly setTouched: (draft: HomeworkInput.Draft) => void;
  /** It has gone. */
  readonly onClosed: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const haptic = useHaptics();
  const [saved, reset] = useAtom(HomeworkState.save(accountId));
  const running = useRunning(HomeworkState.save(accountId));
  const save = useAtomSet(HomeworkState.save(accountId), { mode: "promiseExit" });
  const discard = useAtomSet(HomeworkState.discard(accountId));
  const { touched, closing, done, send, close } = useEntered(draft);
  const pinned = useRoomToPin();
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(HomeworkState.draft({ accountId, key: draftKey }).unkept);
  const isNew = current === undefined;
  const texts = HomeworkInput.texts(current);
  const values = HomeworkInput.values(current, touched, offer);
  const context = { today, offered: offer.courses.map((choice) => choice.id), current };
  const next = HomeworkInput.nextLesson(offer, values);
  const stale = HomeworkInput.problem(values, context);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(HomeworkState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
    Option.orElse(() => Option.fromNullishOr(stale)),
  );

  // What the last save was refused for may no longer hold after a change. A save that runs isn't
  // reset, or a second press would save again.
  const change = (next: HomeworkInput.Draft) => {
    if (done) return;

    if (AsyncResult.isFailure(saved) && !running()) reset(Atom.Reset);
    setTouched(next);
  };

  const submit = async (valid: HomeworkInput.Valid) => {
    send(touched);

    const exit = await save({
      draft: draftKey,
      save:
        current === undefined || id === undefined
          ? HomeworkState.Save.Create({ notebook, id: crypto.randomUUID(), valid, touched })
          : HomeworkState.Save.Update({ notebook, id, valid, current, touched }),
    });

    if (!Exit.isSuccess(exit)) {
      send(undefined);

      return;
    }

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!navigation.isFocused()) return;

    haptic("success");

    HomeworkState.Saved.$match(exit.value, {
      Done: close,
      // What was typed after the press stays here, over the saved homework.
      Kept: () => send(undefined),
      Moved: ({ id: created }) => router.replace(HomeworkRoutes.edit(created)),
    });
  };

  const { form, missing, press } = useHomeworkForm({
    values,
    onFeel: haptic,
    // A second press while the first save runs would save the homework again under a new id. The button
    // stays enabled: a disabled one loses the focus.
    onSave: () => {
      if (!running() && !done) {
        Option.map(HomeworkInput.decode(values, context), (valid) => void submit(valid));
      }
    },
  });

  const drop = () => {
    haptic("light");
    send(touched);
    discard(draftKey);
    close();
  };

  if (offer.courses.length === 0) {
    return (
      <Sheet
        label={label}
        onClose={onClosed}
        footer={
          <Button
            block
            large
            label="Kurse wählen"
            onPress={() => {
              onClosed();
              router.push(HomeworkRoutes.chooseCourses);
            }}
          />
        }
      >
        <NoCourses />
      </Sheet>
    );
  }

  const onChange = (changes: Change) =>
    change(HomeworkInput.touch(touched, changes, values, current));

  const due = (
    <HomeworkDue
      values={values}
      onChange={onChange}
      next={next}
      onNext={() => change(HomeworkInput.dueNext(touched, next, isNew))}
      today={today}
      problem={Option.getOrElse(problem, () => missing)}
      form={form}
      onFeel={haptic}
    />
  );

  return (
    <Sheet
      label={label}
      onClose={onClosed}
      closing={closing}
      footer={
        <>
          {pinned ? due : null}
          <Button
            block
            large
            label={isNew ? "Eintragen" : "Speichern"}
            disabled={stale !== undefined}
            onPress={press}
          />
        </>
      }
    >
      <HomeworkForm
        heading={heading}
        leave={
          !isNew
            ? { label: "Abbrechen", onPress: drop }
            : HomeworkInput.isWritten(touched)
              ? { label: "Verwerfen", onPress: drop }
              : undefined
        }
        values={values}
        onChange={onChange}
        newer={DraftBase.newer(touched, texts)}
        onTake={(field) => change(DraftBase.take(touched, field))}
        onKeep={(field) => change(DraftBase.keep(touched, field, texts))}
        choices={offer.courses}
        days={HomeworkInput.dueDays(today, current)}
        today={today}
        form={form}
        onFeel={haptic}
      >
        {pinned ? null : due}
      </HomeworkForm>
    </Sheet>
  );
}

function Notice({ title, text }: { readonly title: string; readonly text: string }) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text variant="dates">{title}</Text>
      <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: Tokens.space.md, paddingTop: Tokens.space.sm },
});
