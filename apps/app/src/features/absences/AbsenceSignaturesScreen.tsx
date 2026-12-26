import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime } from "@stu/core";
import type { SignerLine } from "@stu/domain-ui/absence/AbsenceSlip";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { LargeSlip, SlipLines, slipWidth, useUncovered } from "@stu/domain-ui/absence/LargeSlip";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { Button } from "@stu/ui/Button";
import { Frame } from "@stu/ui/Frame";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { type ReactNode, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HeroScreen, type Scroller } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { PaperPage } from "../../ui/PaperPage.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * One absence as its slip, large: a line per person with their signature, which can be removed, or with the
 * pencil that leads to the page they sign on.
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

  const absence = Option.flatMap(readable ? reading : Option.none(), (held) =>
    Option.map(Option.fromNullishOr(held.absences.find((each) => each.id === id)), (found) => ({
      absence: found,
      reading: held,
    })),
  );

  if (Option.isSome(absence) && !status.value.locked) {
    return (
      <SignedSlip
        accountId={accountId}
        {...absence.value}
        today={today}
        status={<OfflineChip offline={offline} />}
      />
    );
  }

  return (
    <HeroScreen
      title="Unterschriften"
      status={<OfflineChip offline={offline} />}
      back={AbsencesRoutes.list}
      bar={{}}
    >
      {status.value.locked ? (
        <Notice {...locked("Deine Fehlzeiten")} />
      ) : !readable || Option.isNone(reading) ? null : (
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
      )}
    </HeroScreen>
  );
}

/** The absence's slip with its signatures, and the ways to the next ones. */
function SignedSlip({
  accountId,
  absence,
  reading,
  today,
  status,
}: {
  readonly accountId: string;
  readonly absence: AbsenceBook.Stored;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
  readonly status: ReactNode;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const haptic = useHaptics();
  const visible = useIsFocused();
  const { height } = Frame.useFrame();
  const scroller = useRef<Scroller>(null);
  const teachers = useAtomValue(AbsencesState.teachers(accountId));
  const [landed, setLanded] = useAtom(AbsencesState.landed);
  const setTapped = useAtomSet(AbsencesState.tappedLine);
  const unsign = useAtomSet(AbsencesState.unsign(accountId), { mode: "promiseExit" });
  const remove = useAtomSet(AbsencesState.remove(accountId), { mode: "promiseExit" });
  const confirm = useConfirm();

  const slip = AbsenceBook.largeSlip(absence, { ...reading, teachers });

  // The school's sentence comes once the page is back, as what was signed does.
  const excused = useUncovered(slip.excused, visible);

  const askToRemove = async ({ signer, whose, drawn }: SignerLine) => {
    if (drawn === undefined) return;

    const after =
      whose === "parent" && !reading.ofAge
        ? slip.signers.filter((each) => each.whose !== "parent" && each.status === "Signed")
        : [];

    if ((await confirm.ask(removeQuestion(whose, after))) === "proceed") {
      await unsign({ notebook: reading.notebook, id: absence.id, signer, signature: drawn.id });
    }
  };

  const askToDelete = async () => {
    if ((await confirm.ask(deleteQuestion(AbsenceBook.signed(absence)))) !== "proceed") return;

    const exit = await remove({ notebook: reading.notebook, seen: absence });

    if (Exit.isSuccess(exit)) Navigate.back(router, AbsencesRoutes.list);
  };

  return (
    <PaperPage
      width={slipWidth}
      onBack={() => Navigate.back(router, AbsencesRoutes.list)}
      status={status}
      scroller={scroller}
    >
      <LargeSlip slip={slip} least={Math.min(tallest, height - around)}>
        <SlipLines
          slip={slip}
          today={today}
          visible={visible}
          onSign={(signer, from) => {
            setTapped(from);
            router.push(AbsencesRoutes.sign(absence.id, signer));
          }}
          onRemove={(signer) => void askToRemove(signer)}
          onStamp={() => {
            haptic("success");
            setLanded(landed + 1);
          }}
          onReveal={(place) => scroller.current?.reveal(place)}
        />
      </LargeSlip>
      <View style={styles.below}>
        {excused ? (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {AbsenceText.schoolDecides}
          </Text>
        ) : null}
        <View style={styles.delete}>
          <Link
            variant="callout"
            tone="danger"
            label="Fehlzeit löschen"
            onPress={() => void askToDelete()}
          />
        </View>
      </View>
      {confirm.dialog}
    </PaperPage>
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

/** What stands above and below the slip: the status bar, the way back, "Fehlzeit löschen" and the tabs. */
const around = 254;

/** Points a slip with few lines is high at most. */
const tallest = 640;

const styles = StyleSheet.create({
  blank: { flex: 1 },
  below: { paddingTop: Tokens.space.md, paddingHorizontal: Tokens.space.xs, gap: Tokens.space.xs },
  delete: { flexDirection: "row" },
});
