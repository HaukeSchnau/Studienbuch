import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateText } from "@stu/core";
import { HomeworkPanel } from "@stu/domain-ui/homework/HomeworkPanel";
import { AgendaCard } from "@stu/domain-ui/timetable/AgendaCard";
import { Arrive } from "@stu/ui/Arrive";
import { Link } from "@stu/ui/Link";
import { Pill } from "@stu/ui/Pill";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { Banner } from "../../ui/Banner.tsx";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { AbsenceOverview } from "../absences/AbsenceOverview.tsx";
import { HomeworkRefusals } from "../homework/HomeworkRefusals.tsx";
import { HomeworkRoutes } from "../homework/HomeworkRoutes.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import type { NotebookSchool } from "../device-status/NotebookSchool.ts";
import { KeysState } from "../keys/KeysState.ts";
import { TimetableRoutes } from "../timetable/TimetableRoutes.ts";
import { OverviewState } from "./OverviewState.ts";

/**
 * "Übersicht", the Flutter app's home: "Moin, Lena!" and "Das steht heute an:" in the green hero,
 * the day's lessons on its band, each opening its lesson sheet, the Fehlzeiten card, and the blue
 * homework panel below. Without a timetable the hero names today's date and the card stays away. A
 * refused change waits as a card on the band until the student picks what happens to it.
 */
export function OverviewScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen wave title="Moin!" subtitle="Schön, dass du da bist." />,
    onSome: (accountId) => <AccountOverview accountId={accountId} />,
  });
}

/** Once the school has given notice, a banner above names the day Studienbuch ends there. */
function AccountOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const refresh = DeviceStatus.useRefresh(accountId);
  const { color } = Theme.useTheme();
  const overview = useAtomValue(OverviewState.overview(accountId));
  const toggle = useAtomSet(HomeworkState.setDone(accountId));

  // One identity, so a card renders again only when its homework changed.
  const setDone = useStableCallback((id: string, done: boolean) => {
    if (Option.isNone(overview)) return;

    const { panel, today } = overview.value;

    Option.map(panel, ({ notebook }) => toggle({ notebook, id, doneOn: done ? today : undefined }));
  });

  // Until the notebook is read, the canvas alone: a greeting without the name would flash first.
  if (Option.isNone(overview)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { name, today, locked, readable, offline, reading, panel, agenda, ending } = overview.value;
  const card = Option.getOrUndefined(agenda)?.card;

  const notice = Option.map(ending, (end) => ({
    text: endingText(end),
    action: <Link label="Einträge sichern" onPress={() => router.navigate("/profil")} />,
  }));

  return (
    <Banner notice={Option.getOrUndefined(notice)}>
      <FirstScreen.Shown />
      <HeroScreen
        wave
        title={Option.match(name, { onNone: () => "Moin!", onSome: (first) => `Moin, ${first}!` })}
        subtitle={Option.match(agenda, {
          onNone: () => DateText.long(today),
          onSome: ({ heading }) => heading,
        })}
        status={<OfflineChip offline={offline} />}
        refresh={refresh}
        aside={
          <Pill label="Profil" icon="person" iconOnly onPress={() => router.navigate("/profil")} />
        }
        footer={{
          color: color.panelFold,
          children: (
            <Arrive delay={220} style={styles.grow}>
              <HomeworkPanel
                items={Option.getOrUndefined(panel)?.items}
                locked={locked}
                onToggle={setDone}
                onOpen={(id) => router.push(HomeworkRoutes.detail(id))}
                onAll={() => router.push(HomeworkRoutes.list)}
                onAdd={readable ? () => router.push(HomeworkRoutes.add) : undefined}
                style={styles.grow}
              />
            </Arrive>
          ),
        }}
      >
        <Arrive delay={110} style={styles.band}>
          {card === undefined ? null : (
            <AgendaCard
              items={card.items}
              notice={card.notice}
              stand={Option.getOrUndefined(agenda)?.stand}
              onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
            />
          )}
          {Option.match(reading, {
            onNone: () => null,
            onSome: (reading) => (
              <HomeworkRefusals
                accountId={accountId}
                reading={reading}
                readable={readable}
                today={today}
              />
            ),
          })}
          <AbsenceOverview accountId={accountId} />
        </Arrive>
      </HeroScreen>
    </Banner>
  );
}

/**
 * The banner's words. Past the day the device keeps the entries until it next reaches the server,
 * which then deletes them here.
 */
const endingText = ({ endsOn, passed }: NotebookSchool.Ending) =>
  passed
    ? "Studienbuch ist an deiner Schule beendet. Sichere deine Einträge jetzt: Beim nächsten Abgleich werden sie von diesem Gerät gelöscht."
    : `Studienbuch endet an deiner Schule am ${DateText.formal(endsOn)}. Sichere vorher deine Einträge.`;

const styles = StyleSheet.create({
  blank: { flex: 1 },
  band: { gap: Tokens.space.lg },
  grow: { flexGrow: 1 },
});
