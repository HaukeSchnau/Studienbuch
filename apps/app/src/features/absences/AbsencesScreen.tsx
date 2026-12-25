import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Term } from "@stu/core";
import { AbsenceList } from "@stu/domain-ui/absence/AbsenceList";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceClosed } from "./AbsenceClosed.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsenceRefusals } from "./AbsenceRefusals.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * Fehlzeiten, legacy's "Meine Fehlzeiten": one term's absences, newest first, and the way to note,
 * sign or delete one. The Halbjahr switch shows once the student has chosen courses for more than
 * one term. A term whose days the device no longer or not yet holds lessons of says so instead of
 * offering the sheet.
 */
export function AbsencesScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Fehlzeiten" back="/" />,
    onSome: (accountId) => <AccountAbsences accountId={accountId} />,
  });
}

function AccountAbsences({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);
  const remove = useAtomSet(AbsencesState.remove(accountId), { mode: "promiseExit" });
  const confirm = useConfirm(Option.exists(status, (current) => current.readable));

  const books = Option.match(
    Option.flatMap(status, (current) => current.reading),
    { onNone: () => [], onSome: AbsenceBook.terms },
  );

  const lessons = AbsencesState.useLessons(accountId, books);

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading, readable } = status.value;
  const term = Term.shown(books, today, halbjahr);

  const askToDelete = async (
    notebook: AbsencesState.Reading["notebook"],
    id: string,
    signed: boolean,
  ) => {
    if ((await confirm.ask(deleteQuestion(signed))) === "proceed") await remove({ notebook, id });
  };

  return (
    <HeroScreen
      title="Fehlzeiten"
      subtitle={Option.getOrUndefined(Option.map(term, (each) => each.name))}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
      back="/"
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <AbsenceRefusals accountId={accountId} reading={value} today={today} />,
      })}
      {status.value.locked ? (
        <Notice {...locked("Deine Fehlzeiten")} />
      ) : !readable || Option.isNone(reading) ? null : Option.isNone(term) ? (
        <Notice
          title="Noch keine Kurse"
          text="Deine Kurse wählst du, sobald das neue Schuljahr hier steht. Danach trägst du hier deine Fehlzeiten ein."
        />
      ) : (
        <View style={styles.content}>
          {books.length > 1 ? (
            <Card padded>
              <PillChoice
                label="Halbjahr"
                options={books.map((each) => ({ value: each.id, label: each.name }))}
                value={Option.some(term.value.id)}
                onChange={(id) => router.setParams({ halbjahr: id })}
              />
            </Card>
          ) : null}
          <AbsenceList
            absences={term.value.absences.map((each) => AbsenceBook.line(each, reading.value))}
            today={today}
            onSignatures={(id) => router.push(AbsencesRoutes.signatures(id))}
            onDelete={(id) =>
              void askToDelete(
                reading.value.notebook,
                id,
                term.value.absences.some((each) => each.id === id && AbsenceBook.signed(each)),
              )
            }
          />
          {Option.match(lessons, {
            // Nothing until the lessons are read, so the button doesn't flash a reason away.
            onNone: () => null,
            onSome: ({ days }) => {
              const reach = AbsenceInput.reach(term.value, days);

              return reach._tag === "Open" ? (
                <Button
                  kind="action"
                  icon="plus"
                  label="Fehlzeit eintragen"
                  onPress={() => router.push(AbsencesRoutes.add(term.value.id))}
                />
              ) : (
                <Text variant="footnote" style={{ color: color.inkSoft }}>
                  {AbsenceClosed.text[reach._tag]}
                </Text>
              );
            },
          })}
        </View>
      )}
      {confirm.dialog}
    </HeroScreen>
  );
}

// It names no day: the phones' system alert, which the app can't close, would otherwise keep it
// on screen after the notebook locks.
const deleteQuestion = (signed: boolean): Question => ({
  title: "Fehlzeit löschen?",
  paragraphs: [
    `Sie verschwindet auf allen deinen Geräten${signed ? ", mit den Unterschriften" : ""}.`,
  ],
  proceed: "Löschen",
});

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
});
