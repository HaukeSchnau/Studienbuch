import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Absence, CivilTime, Term } from "@stu/core";
import { AbsenceBoard, type AbsenceBoardProps } from "@stu/domain-ui/absence/AbsenceBoard";
import { Glyph, type PageAction } from "@stu/ui/PageBar";
import { PillChoice } from "@stu/ui/PillChoice";
import { Segments } from "@stu/ui/Segments";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useRef } from "react";
import { StyleSheet, View } from "react-native";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HeroScreen, type Scroller } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { SecondPage } from "../../ui/SecondPage.tsx";
import { TwoPages, usePages, usePlaces } from "../../ui/TwoPages.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceClosed } from "./AbsenceClosed.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsenceRefusals } from "./AbsenceRefusals.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";
import { AbsenceTermView, useTermDays } from "./AbsenceTermView.tsx";

/**
 * Fehlzeiten. It opens on "Offen": what the student still has to do, a missed Klausur to sort out and
 * signatures to get, with what is done below. "Halbjahr" shows one term's days. A page wide enough shows
 * both at once, where touching a slip or its day marks the two. The address keeps the view last touched
 * and the term, so back, a reload and a phone that closes return to them.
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
  // The first page keeps its half while the second is empty, so its title never moves.
  const arrangement = usePages();
  const scroller = useRef<Scroller>(null);
  const inTerm = ansicht === AbsencesRoutes.termView;

  // "Offen" alone adds to the term that holds today. Beside the calendar, the term it shows.
  const term = Option.flatMap(status, ({ today }) =>
    Term.shown(books, today, inTerm || arrangement !== "One" ? halbjahr : undefined),
  );

  // What both pages show, once there is something to show.
  const content = Option.flatMap(status, ({ today, reading, readable, locked: closed }) =>
    readable && !closed
      ? Option.map(Option.all({ reading, term }), (all) => ({ ...all, today }))
      : Option.none(),
  );

  const days = useTermDays({
    content,
    plan: Option.flatMap(lessons, ({ plan }) => plan),
  });

  const both = arrangement !== "One";
  const view = inTerm ? AbsencesRoutes.termView : "offen";

  usePlaces(scroller, { view: both ? "offen" : view, arrangement });

  if (Option.isNone(status)) {
    return (
      <TwoPages
        arrangement={arrangement}
        onTouch={() => {}}
        first={
          <HeroScreen
            title="Fehlzeiten"
            refresh={refresh}
            back="/"
            bar={{ titled: arrangement === "Below" }}
          />
        }
        second={null}
      />
    );
  }

  const { today, offline, reading, readable } = status.value;

  const reach = Option.all({ term, lessons }).pipe(
    Option.filter(() => readable),
    Option.map(({ term: shown, lessons: { days: taught } }) => AbsenceInput.reach(shown, taught)),
  );

  const show = (next: string) => {
    if (next !== view) {
      router.setParams({ ansicht: next === AbsencesRoutes.termView ? next : undefined });
    }
  };

  /** Beside the calendar, a slip marks its day there, in the term that has it. */
  const mark = (id: string) => {
    const of = books.find(({ absences }) => absences.some((absence) => absence.id === id));
    const absence = of?.absences.find((each) => each.id === id);
    const missed = absence === undefined ? [] : Absence.missedDays([absence]);
    // The calendar has no weekend.
    const day = missed.find(({ date }) => CivilTime.dayOfWeek(date) <= 5)?.date;

    if (of === undefined || day === undefined) {
      router.push(AbsencesRoutes.signatures(id));

      return;
    }

    days.mark(day, of.id);
    router.setParams({ halbjahr: of.id, ansicht: undefined });
  };

  const termView = Option.match(content, {
    onNone: () => null,
    onSome: ({ term: shown }) => (
      <AbsenceTermView
        books={books}
        term={shown}
        days={days}
        arrangement={arrangement}
        saidBeside={
          both && AbsenceBook.thisYear(books, today).every(({ absences }) => absences.length === 0)
        }
        onChoose={(day) => {
          days.choose(day, both);
          // TalkBack's double tap comes without a touch, which `TwoPages` would hear.
          show(AbsencesRoutes.termView);
        }}
      />
    ),
  });

  // Why nothing more can be added to the shown term, right under its days.
  const closed = Option.match(reach, {
    // Nothing until the lessons are read, so no reason flashes by.
    onNone: () => null,
    onSome: ({ _tag }) =>
      _tag === "Open" ? null : (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {AbsenceClosed.text[_tag]}
        </Text>
      ),
  });

  const add: PageAction | undefined = Option.exists(reach, ({ _tag }) => _tag === "Open")
    ? {
        label: "Fehlzeit eintragen",
        icon: "plus",
        onPress: () => router.push(AbsencesRoutes.add(Option.getOrUndefined(term)?.id)),
      }
    : undefined;

  return (
    <TwoPages
      arrangement={arrangement}
      sheet
      onTouch={(page) => show(page === "Second" ? AbsencesRoutes.termView : "offen")}
      corner={add === undefined ? undefined : <Glyph {...add} color={color.accent} />}
      first={
        <HeroScreen
          scroller={scroller}
          title="Fehlzeiten"
          status={<OfflineChip offline={offline} />}
          refresh={refresh}
          back="/"
          bar={{
            titled: arrangement === "Below",
            action: add,
          }}
        >
          {Option.match(reading, {
            onNone: () => null,
            onSome: (value) => (
              <AbsenceRefusals accountId={accountId} reading={value} today={today} />
            ),
          })}
          {status.value.locked ? (
            <Notice {...locked("Deine Fehlzeiten")} />
          ) : !readable || Option.isNone(reading) ? null : Option.isNone(term) ? (
            <Notice
              title="Noch keine Kurse"
              text="Deine Kurse wählst du, sobald sie hier stehen. Danach trägst du hier deine Fehlzeiten ein."
            />
          ) : (
            <View style={styles.content}>
              {both ? null : (
                <Views
                  label="Ansicht"
                  options={views}
                  value={Option.some(view)}
                  onChange={(next) => {
                    haptic("tick");

                    // The pills tell the chosen one again as well.
                    if (next !== view) days.forget();

                    show(next);
                  }}
                />
              )}
              {inTerm && !both ? (
                termView
              ) : (
                <OpenAbsences
                  accountId={accountId}
                  reading={reading.value}
                  today={today}
                  beside={
                    both
                      ? {
                          marked: days.marked,
                          // The page opens at its top, whatever day the calendar starts with.
                          asked: days.asked,
                          onMarked: (slip) => {
                            scroller.current?.reveal(slip);
                            days.answered();
                          },
                          onOpen: mark,
                        }
                      : undefined
                  }
                  inLine={arrangement === "Below"}
                />
              )}
              {both ? null : closed}
            </View>
          )}
        </HeroScreen>
      }
      second={
        <SecondPage arrangement={arrangement} sheet>
          <View style={styles.content}>
            {termView}
            {closed}
          </View>
        </SecondPage>
      }
    />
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
  beside,
  inLine,
}: {
  readonly accountId: string;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
  /** The calendar stands beside: what it marks here, and a slip pressed marks its day there. */
  readonly beside:
    | (Pick<AbsenceBoardProps, "marked" | "asked" | "onMarked"> & {
        readonly onOpen: (id: string) => void;
      })
    | undefined;
  readonly inLine: boolean;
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
      onOpen={beside?.onOpen ?? ((id) => router.push(AbsencesRoutes.signatures(id)))}
      marked={beside?.marked}
      asked={beside?.asked}
      onMarked={beside?.onMarked}
      inLine={inLine}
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
  content: { gap: Tokens.space.lg },
});
