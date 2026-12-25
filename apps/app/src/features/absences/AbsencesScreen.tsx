import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { type CivilTime, Term } from "@stu/core";
import { AbsenceBoard } from "@stu/domain-ui/absence/AbsenceBoard";
import { PillChoice } from "@stu/ui/PillChoice";
import { Segments } from "@stu/ui/Segments";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceClosed } from "./AbsenceClosed.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsenceRefusals } from "./AbsenceRefusals.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";
import { AbsenceTermView } from "./AbsenceTermView.tsx";

/**
 * Fehlzeiten. It opens on "Offen": what the student still has to do, a missed Klausur to sort out and
 * signatures to get, with what is done below. "Halbjahr" shows one term's days. The address keeps
 * the view and the term, so back and a reload return to them.
 */
export function AbsencesScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Fehlzeiten" back="/" bar={{}} />,
    onSome: (accountId) => <AccountAbsences accountId={accountId} />,
  });
}

function AccountAbsences({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const { halbjahr, ansicht } = useLocalSearchParams<{ halbjahr?: string; ansicht?: string }>();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);
  const haptic = useHaptics();
  // At large text "Halbjahr" doesn't fit half a phone's width.
  const Views = useLargeFont() ? PillChoice : Segments;

  const books = Option.match(
    Option.flatMap(status, (current) => current.reading),
    { onNone: () => [], onSome: AbsenceBook.terms },
  );

  const lessons = AbsencesState.useLessons(accountId, books);

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading, readable } = status.value;
  const inTerm = ansicht === AbsencesRoutes.termView;
  // "Offen" adds to the term that holds today.
  const term = Term.shown(books, today, inTerm ? halbjahr : undefined);

  const reach = Option.all({ term, lessons }).pipe(
    Option.filter(() => readable),
    Option.map(({ term: shown, lessons: { days } }) => AbsenceInput.reach(shown, days)),
  );

  const view = inTerm ? AbsencesRoutes.termView : "offen";

  const show = (next: string) => {
    haptic("tick");
    router.setParams({ ansicht: next === AbsencesRoutes.termView ? next : undefined });
  };

  return (
    <HeroScreen
      title="Fehlzeiten"
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
      back="/"
      bar={{
        action: Option.exists(reach, ({ _tag }) => _tag === "Open")
          ? {
              label: "Fehlzeit eintragen",
              icon: "plus",
              onPress: () => router.push(AbsencesRoutes.add(Option.getOrUndefined(term)?.id)),
            }
          : undefined,
      }}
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
          text="Sobald du deine Kurse gewählt hast, kannst du hier Fehlzeiten eintragen."
        />
      ) : (
        <View style={styles.content}>
          <Views label="Ansicht" options={views} value={Option.some(view)} onChange={show} />
          {inTerm ? (
            <AbsenceTermView
              accountId={accountId}
              reading={reading.value}
              books={books}
              term={term.value}
              plan={Option.flatMap(lessons, ({ plan }) => plan)}
              today={today}
            />
          ) : (
            <OpenAbsences accountId={accountId} reading={reading.value} today={today} />
          )}
          {Option.match(reach, {
            // Nothing until the lessons are read, so no reason flashes by.
            onNone: () => null,
            onSome: ({ _tag }) =>
              _tag === "Open" ? null : (
                <Text variant="footnote" style={{ color: color.inkSoft }}>
                  {AbsenceClosed.text[_tag]}
                </Text>
              ),
          })}
        </View>
      )}
    </HeroScreen>
  );
}

const views = [
  { value: "offen", label: "Offen" },
  { value: AbsencesRoutes.termView, label: "Halbjahr" },
];

function OpenAbsences({
  accountId,
  reading,
  today,
}: {
  readonly accountId: string;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
}) {
  const router = useRouter();
  const haptic = useHaptics();
  const teachers = useAtomValue(AbsencesState.teachers(accountId));
  const settle = useAtomSet(AbsencesState.settleExam(accountId));
  const [landed, setLanded] = useAtom(AbsencesState.landed);

  return (
    <AbsenceBoard
      board={AbsenceBook.board({ ...reading, teachers }, today)}
      today={today}
      visible={useIsFocused()}
      reader={useAtomValue(screenReaderOn)}
      landed={landed}
      onStamp={() => {
        haptic("success");
        setLanded(landed + 1);
      }}
      onOpen={(id) => router.push(AbsencesRoutes.signatures(id))}
      onSign={(id, signer) => router.push(AbsencesRoutes.sign(id, signer))}
      onSettle={(exam, settled) => {
        // The stamp has its own as it lands.
        if (!settled) haptic("light");

        settle({ notebook: reading.notebook, exam, settled });
      }}
    />
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
});
