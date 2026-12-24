import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime, Signature } from "@stu/core";
import { AbsenceSignatures, type Signed } from "@stu/domain-ui/absence/AbsenceSignatures";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { Button } from "@stu/ui/Button";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * One absence's signatures, as its line of the paper Studienbuch: what is signed, each with a way
 * to remove it, and the way to the page the next person signs on.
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
      underline
      status={<OfflineChip offline={offline} />}
      back={AbsencesRoutes.list}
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

/** The absence's signatures, and the way to the next one. */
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
  const sign = useAtomSet(AbsencesState.sign(accountId), { mode: "promiseExit" });
  const confirm = useConfirm();

  const line = AbsenceBook.line(absence, reading);
  const drawn = { parent: absence.parentSignature, teacher: absence.teacherSignature };

  const signed = line.signers.flatMap((signing): ReadonlyArray<Signed> => {
    const signature = drawn[signing.signer];

    return signature === undefined ? [] : [{ ...signing, drawn: signature }];
  });

  const askToRemove = async (signer: Signature.Signer) => {
    if ((await confirm.ask(removeQuestion(signer))) === "proceed") {
      await sign({ notebook: reading.notebook, id: absence.id, signer, signature: null });
    }
  };

  return (
    <View style={styles.content}>
      <AbsenceSignatures
        absence={line}
        signed={signed}
        today={today}
        onRemove={(signer) => void askToRemove(signer)}
      />
      {line.excused ? null : (
        <Button
          kind="action"
          label="Unterschreiben lassen"
          onPress={() => router.push(AbsencesRoutes.sign(absence.id))}
        />
      )}
      {confirm.dialog}
    </View>
  );
}

const removeQuestion = (signer: Signature.Signer): Question => ({
  title: `${SignatureText.of(signer)} entfernen?`,
  paragraphs: ["Sie verschwindet auf allen deinen Geräten."],
  proceed: "Entfernen",
});

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
});
