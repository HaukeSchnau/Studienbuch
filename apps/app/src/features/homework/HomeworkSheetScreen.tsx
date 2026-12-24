import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime, Notebook } from "@stu/core";
import { HomeworkForm, NoCourses, OpeningForm } from "@stu/domain-ui/homework/HomeworkForm";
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
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useDropWhenGone } from "../../ui/useDropWhenGone.ts";
import { useFinal } from "../../ui/useFinal.ts";
import { useSheetLeave } from "../../ui/useSheetLeave.ts";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkSheetState } from "./HomeworkSheetState.ts";
import { HomeworkState } from "./HomeworkState.ts";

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
  const discard = useAtomSet(HomeworkState.discard(accountId), { mode: "promise" });

  // An edit ends on the homework's page, also when the sheet was opened by its address.
  const close = () => {
    reset(Atom.Reset);

    if (id === undefined) Navigate.back(router, HomeworkRoutes.list);
    else router.dismissTo(HomeworkRoutes.detail(id));
  };

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  // Gone, as when another device deleted it. Its edit draft would never be read again.
  const gone =
    id !== undefined && Option.exists(reading, (r) => !r.homework.some((each) => each.id === id));

  useDropWhenGone(gone, () => void discard(key));

  const label = id === undefined ? "Hausaufgabe hinzufügen" : "Hausaufgabe bearbeiten";

  // Opened by its address on a device without the notebook's key, as after a reload.
  if (Option.exists(status, (current) => current.locked)) {
    return (
      <Sheet label={label} onClose={close}>
        <Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} onClose={close} />
      </Sheet>
    );
  }

  const heading = id === undefined ? "Hausaufgabe" : "Bearbeiten";

  if (Option.isSome(reading) && (Option.isNone(offered) || AsyncResult.isInitial(draft))) {
    return (
      <Sheet label={label} onClose={close} footer={<View style={styles.button} />}>
        <OpeningForm heading={heading} />
      </Sheet>
    );
  }

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (
    Option.isNone(status) ||
    Option.isNone(reading) ||
    Option.isNone(offered) ||
    !AsyncResult.isSuccess(draft)
  ) {
    return (
      <Sheet label={label} onClose={close}>
        <Button small kind="secondary" label="Schließen" onPress={close} />
      </Sheet>
    );
  }

  const { today } = status.value;
  const { notebook } = reading.value;
  const stored = reading.value.homework.find((each) => each.id === id);

  if (id !== undefined && stored === undefined) {
    return (
      <Sheet label={label} onClose={close}>
        <Notice
          title="Diese Hausaufgabe gibt es nicht mehr"
          text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
          onClose={close}
        />
      </Sheet>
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
      close={close}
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
  close,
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
  readonly close: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const haptic = useHaptics();
  const [saved, reset] = useAtom(HomeworkState.save(accountId));
  const save = useAtomSet(HomeworkState.save(accountId), { mode: "promiseExit" });
  const { leaving, leave } = useSheetLeave(close);
  const discard = useAtomSet(HomeworkState.discard(accountId), { mode: "promise" });
  const { shown: touched, over, finish } = useFinal(draft);
  const isNew = current === undefined;
  const values = HomeworkInput.values(current, touched, offer);
  const context = { today, offered: offer.courses.map((choice) => choice.id), current };
  const next = values.courseId === null ? undefined : offer.next.get(values.courseId);
  const stale = HomeworkInput.problem(values, context);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(HomeworkState.Unsaved)),
    Option.map((unsaved) => RefusalText.sentence({ _tag: unsaved.reason })),
    Option.orElse(() => Option.fromNullishOr(stale)),
  );

  // What the last save was refused for may no longer hold after a change.
  const change = (next: HomeworkInput.Draft) => {
    if (over) return;

    if (AsyncResult.isFailure(saved)) reset(Atom.Reset);
    setTouched(next);
  };

  const submit = async (valid: HomeworkInput.Valid) => {
    const exit = await save({
      draft: draftKey,
      save:
        current === undefined || id === undefined
          ? HomeworkState.Save.Create({ notebook, id: crypto.randomUUID(), valid, touched })
          : HomeworkState.Save.Update({ notebook, id, valid, current, touched }),
    });

    if (!Exit.isSuccess(exit)) return;

    haptic("success");

    if (exit.value._tag === "Done") {
      finish(touched);
      setTouched({});
    }

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!navigation.isFocused()) return;

    HomeworkState.Saved.$match(exit.value, {
      Done: leave,
      // What was typed after the press stays here, over the saved homework.
      Kept: () => undefined,
      Moved: ({ id: created }) => router.replace(HomeworkRoutes.edit(created)),
    });
  };

  const { form, press } = useHomeworkForm({
    values,
    onFeel: haptic,
    // A second press while the first save runs would interrupt it, and once that one had written, save
    // the homework again under a new id. The button stays enabled: a disabled one loses the focus.
    onSave: () => {
      if (!saved.waiting && !over) {
        Option.map(HomeworkInput.decode(values, context), (valid) => void submit(valid));
      }
    },
  });

  const drop = () => {
    haptic("light");
    finish(touched);
    void discard(draftKey).then(leave);
  };

  if (offer.courses.length === 0) {
    return (
      <Sheet
        label={label}
        onClose={leave}
        leaving={leaving}
        footer={
          <Button
            block
            large
            label="Kurse wählen"
            onPress={() => {
              close();
              router.push(HomeworkRoutes.chooseCourses);
            }}
          />
        }
      >
        <NoCourses />
      </Sheet>
    );
  }

  return (
    <Sheet
      label={label}
      onClose={leave}
      leaving={leaving}
      footer={
        <Button
          block
          large
          label={isNew ? "Eintragen" : "Speichern"}
          disabled={stale !== undefined}
          onPress={press}
        />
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
        onChange={(changes) => change(HomeworkInput.touch(touched, changes, values, isNew))}
        choices={offer.courses}
        next={next}
        onNext={() => change(HomeworkInput.dueNext(touched, next, isNew))}
        days={HomeworkInput.dueDays(today, current)}
        today={today}
        problem={Option.getOrUndefined(problem)}
        form={form}
        onFeel={haptic}
      />
    </Sheet>
  );
}

function Notice({
  title,
  text,
  onClose,
}: {
  readonly title: string;
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text variant="headline" weight="bold">
        {title}
      </Text>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {text}
      </Text>
      <View style={styles.close}>
        <Button small kind="secondary" label="Schließen" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall as `Button`'s `large`, which takes its place.
  button: { height: 54 },
  notice: { gap: Tokens.space.sm },
  close: { alignItems: "flex-end", marginTop: Tokens.space.sm },
});
