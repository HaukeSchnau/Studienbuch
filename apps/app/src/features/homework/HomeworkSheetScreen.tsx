import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { HomeworkForm } from "@stu/domain-ui/homework/HomeworkForm";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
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

import { Kept } from "../../infra/runtime/Kept.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { useDropWhenGone } from "../../ui/useDropWhenGone.ts";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";

/**
 * The add sheet, and with an id the same sheet filled in to edit (D69). "Hausaufgabe eintragen" on
 * a lesson opens it with the course and due date chosen (`HomeworkRoutes.addFor`). What the student
 * types stays in a draft until it is saved or "Abbrechen" drops it, so a sheet closed by mistake or
 * an app the system ended opens again as it was. "Speichern" closes it once this device saved.
 */
export function HomeworkSheetScreen() {
  const { id, ...params } = useLocalSearchParams<{
    id?: string;
    courseId?: string;
    dueOn?: string;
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
  const navigation = useNavigation();
  const key = HomeworkInput.draftKey(id, params);
  const status = useAtomValue(HomeworkState.screen(accountId));
  const [draft, setDraft] = useAtom(HomeworkState.draft({ accountId, key }));
  const [saved, reset] = useAtom(HomeworkState.save(accountId));
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(Kept.unkept);
  const running = useRunning(HomeworkState.save(accountId));
  const save = useAtomSet(HomeworkState.save(accountId), { mode: "promiseExit" });
  const discard = useAtomSet(HomeworkState.discard(accountId), { mode: "promise" });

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

  useDropWhenGone(gone, () => void discard(key));

  const heading = id === undefined ? "Hausaufgabe hinzufügen" : "Hausaufgabe bearbeiten";

  // Opened by its address on a device without the notebook's key, as after a reload.
  if (Option.exists(status, (current) => current.locked)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} onClose={close} />
      </Sheet>
    );
  }

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading) || !AsyncResult.isSuccess(draft)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Button small kind="secondary" label="Schließen" onPress={close} />
      </Sheet>
    );
  }

  const { today } = status.value;
  const { notebook } = reading.value;
  const stored = reading.value.homework.find((each) => each.id === id);

  if (id !== undefined && stored === undefined) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice
          title="Diese Hausaufgabe gibt es nicht mehr"
          text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
          onClose={close}
        />
      </Sheet>
    );
  }

  const current: HomeworkInput.Current | undefined = stored;
  const touched = draft.value;
  const texts = HomeworkInput.texts(current);
  const choices = HomeworkState.choices(reading.value, today, current?.courseId);
  const offered = choices.map((choice) => choice.id);

  const values = HomeworkInput.values(
    current,
    touched,
    HomeworkInput.prefilled(params, { today, offered }),
  );

  const context = { today, offered, current };
  const valid = HomeworkInput.decode(values, context);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(HomeworkState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
    Option.orElse(() => Option.fromNullishOr(HomeworkInput.problem(values, context))),
  );

  const submit = async (ready: HomeworkInput.Valid) => {
    const exit = await save({
      draft: key,
      save:
        current === undefined || id === undefined
          ? HomeworkState.Save.Create({ notebook, id: crypto.randomUUID(), valid: ready, touched })
          : HomeworkState.Save.Update({ notebook, id, valid: ready, current, touched }),
    });

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!Exit.isSuccess(exit) || !navigation.isFocused()) return;

    HomeworkState.Saved.$match(exit.value, {
      Done: close,
      // What was typed after the press stays here, over the saved homework.
      Kept: () => undefined,
      Moved: ({ id: created }) => router.replace(HomeworkRoutes.edit(created)),
    });
  };

  return (
    <Sheet label={heading} onClose={close}>
      <HomeworkForm
        heading={heading}
        values={values}
        onChange={(changes) => setDraft(DraftBase.touch(touched, changes, texts))}
        newer={DraftBase.newer(touched, texts)}
        onTake={(field) => setDraft(DraftBase.take(touched, field))}
        onKeep={(field) => setDraft(DraftBase.keep(touched, field, texts))}
        choices={choices}
        days={HomeworkInput.dueDays(today, current)}
        today={today}
        canSave={Option.isSome(valid)}
        problem={Option.getOrUndefined(problem)}
        // A second press while the first save runs would save the homework again under a new id.
        // Not `canSave`: a disabled button loses the focus.
        onSave={() => {
          if (!running()) Option.map(valid, (ready) => void submit(ready));
        }}
        onCancel={() => void discard(key).then(close)}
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
  notice: { gap: Tokens.space.sm },
  close: { alignItems: "flex-end", marginTop: Tokens.space.sm },
});
