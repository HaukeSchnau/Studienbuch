import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime } from "@stu/core";
import type { SignerLine } from "@stu/domain-ui/absence/AbsenceFacts";
import { AbsenceSignatures } from "@stu/domain-ui/absence/AbsenceSignatures";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Theme } from "@stu/ui/Theme";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * One absence's signatures, as its line of the paper Studienbuch: what is signed, each with a way
 * to remove it, and the ways to the page the next person signs on.
 */
export function AbsenceSignaturesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSignatures accountId={accountId} id={id} />,
  });
}

function AccountSignatures({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const status = useAtomValue(AbsencesState.screen(accountId));

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading, readable } = status.value;

  const absence = Option.flatMap(reading, (held) =>
    Option.fromNullishOr(held.absences.find((each) => each.id === id)),
  );

  return (
    <HeroScreen
      title="Unterschriften"
      status={<OfflineChip offline={offline} />}
      back={AbsencesRoutes.list}
      bar={{}}
    >
      {status.value.locked ? (
        <Notice {...locked("Deine Fehlzeiten")} />
      ) : !readable || Option.isNone(reading) ? null : Option.isNone(absence) ? (
        <Notice
          title="Diese Fehlzeit gibt es nicht mehr"
          text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
          action={
            <Button
              small
              kind="action"
              label="Alle Fehlzeiten"
              onPress={() => router.replace(AbsencesRoutes.list)}
            />
          }
        />
      ) : (
        <Signatures
          accountId={accountId}
          absence={absence.value}
          reading={reading.value}
          today={today}
        />
      )}
    </HeroScreen>
  );
}

/** The absence's signatures, and the ways to the next ones. */
function Signatures({
  accountId,
  absence,
  reading,
  today,
}: {
  readonly accountId: string;
  readonly absence: AbsenceBook.Stored;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
}) {
  const router = useRouter();
  const unsign = useAtomSet(AbsencesState.unsign(accountId), { mode: "promiseExit" });
  const remove = useAtomSet(AbsencesState.remove(accountId), { mode: "promiseExit" });
  const confirm = useConfirm();

  const line = AbsenceBook.line(absence, reading);

  const askToRemove = async ({ signer, whose, drawn }: SignerLine) => {
    if (drawn === undefined) return;

    const teachers =
      whose === "parent" && !reading.ofAge
        ? line.signers.filter((each) => each.whose !== "parent" && each.status === "Signed")
        : [];

    if ((await confirm.ask(removeQuestion(whose, teachers))) === "proceed") {
      await unsign({ notebook: reading.notebook, id: absence.id, signer, signature: drawn.id });
    }
  };

  const askToDelete = async () => {
    if ((await confirm.ask(deleteQuestion(AbsenceBook.signed(absence)))) !== "proceed") return;

    const exit = await remove({ notebook: reading.notebook, id: absence.id });

    if (Exit.isSuccess(exit)) Navigate.back(router, AbsencesRoutes.list);
  };

  return (
    <>
      <AbsenceSignatures
        absence={line}
        today={today}
        onSign={(signer) => router.push(AbsencesRoutes.sign(absence.id, signer))}
        onRemove={(signer) => void askToRemove(signer)}
      />
      <View style={styles.delete}>
        <Link
          variant="callout"
          icon="delete"
          tone="danger"
          label="Fehlzeit löschen"
          onPress={() => void askToDelete()}
        />
      </View>
      {confirm.dialog}
    </>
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

/** `teachers` are those whose signatures stop counting once the parent's is gone. */
const removeQuestion = (
  whose: SignatureText.Whose,
  teachers: ReadonlyArray<SignerLine>,
): Question => ({
  title: `${SignatureText.of(whose)} entfernen?`,
  paragraphs: [
    "Sie verschwindet auf allen deinen Geräten.",
    ...(teachers.length === 0
      ? []
      : [
          teachers.every((each) => each.whose === "classTeacher")
            ? "Auch die Unterschrift der Klassenlehrkraft zählt dann nicht mehr."
            : "Auch die Unterschriften der Lehrkräfte zählen dann nicht mehr.",
        ]),
  ],
  proceed: "Entfernen",
});

const styles = StyleSheet.create({
  blank: { flex: 1 },
  delete: { flexDirection: "row" },
});
