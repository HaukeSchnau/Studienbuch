import { useAtomValue } from "@effect/atom-react";
import { DateText } from "@stu/core";
import { Arrive } from "@stu/ui/Arrive";
import { Link, type LinkProps } from "@stu/ui/Link";
import { Note } from "@stu/ui/Note";
import { ProfileButton } from "@stu/ui/ProfileButton";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { Banner } from "../../ui/Banner.tsx";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { useArrangement } from "../../ui/navigation/useArrangement.ts";
import { NoticeRoom } from "../../ui/NoticeRoom.ts";
import { useNoticeFrame } from "../../ui/useNoticeFrame.ts";
import { AbsenceOverview } from "../absences/AbsenceOverview.tsx";
import { HomeworkOverview } from "../homework/HomeworkOverview.tsx";
import { HomeworkRefusals } from "../homework/HomeworkRefusals.tsx";
import { HomeworkUndo } from "../homework/HomeworkUndo.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import {
  DayListOverview,
  DaySnow,
  useSnow,
  DayOverview,
  useDayHeading,
  useWidePage,
} from "./DayOverview.tsx";
import { Profile } from "../profile/Profile.ts";
import { TermChangeOverview } from "../term-change/TermChangeOverview.tsx";
import { LessonBeside } from "../timetable/LessonBeside.tsx";
import { useLessonBeside } from "../timetable/useLessonBeside.ts";
import { OverviewState } from "./OverviewState.ts";

/**
 * "Übersicht", the home: "Moin, Lena!" and the day on the green hero's wave (`DayOverview`), the
 * Fehlzeiten card, and the blue homework panel below. A refused change waits as a card under the
 * wave until the student picks what happens to it.
 */
export function OverviewScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Moin!" subtitle="Schön, dass du da bist." />,
    onSome: (accountId) => <AccountOverview accountId={accountId} />,
  });
}

/**
 * Once the school has given notice, a banner above names the day Studienbuch ends there. Nothing else
 * tells it, so where a notice above the tabs leaves the banner no room, a note on the page does.
 */
function AccountOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const refresh = DeviceStatus.useRefresh(accountId);
  const { color } = Theme.useTheme();
  const overview = useAtomValue(OverviewState.overview(accountId));
  const listed = useLargeText();
  const wide = useWidePage() && !listed;
  const railed = useArrangement() !== "bar";
  const heading = useDayHeading(accountId);
  const snows = useSnow(accountId);
  const refused = useAtomValue(OverviewState.refused(accountId));
  const lessons = useLessonBeside();
  const ending = Option.getOrUndefined(Option.flatMap(overview, (now) => now.ending));
  const text = ending === undefined ? "" : endingText(ending);
  const waits = NoticeRoom.waits(text, useNoticeFrame());

  // Until the notebook is read, the canvas alone: a greeting without the name would flash first.
  if (Option.isNone(overview)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { name, offline, reading } = overview.value;

  // Nothing to save here: the text sends the student to a device that can.
  const save = (tone?: LinkProps["tone"]) =>
    ending === undefined || (ending.passed && !ending.canSave) ? null : (
      <Link label="Einträge sichern" tone={tone} onPress={() => router.navigate("/profil")} />
    );

  return (
    <Banner notice={ending === undefined ? undefined : { text, action: save() }}>
      <FirstScreen.Shown />
      <HeroScreen
        title={Option.match(name, { onNone: () => "Moin!", onSome: (first) => `Moin, ${first}!` })}
        subtitle={heading}
        columns={wide}
        unseen={railed}
        sky={snows ? <DaySnow /> : undefined}
        day={listed ? undefined : <DayOverview accountId={accountId} lessons={lessons} />}
        status={<OfflineChip offline={offline} onWave={!listed} />}
        refresh={refresh}
        aside={
          <ProfileButton
            initials={Option.getOrUndefined(Option.map(name, Profile.initials))}
            onCanvas={listed}
            onPress={() => router.navigate("/profil")}
          />
        }
        footer={{
          color: color.panel,
          children: (
            <Arrive delay={220} style={styles.grow}>
              <HomeworkOverview accountId={accountId} style={styles.grow} />
            </Arrive>
          ),
        }}
      >
        <Arrive delay={110} style={styles.band}>
          {ending === undefined || !waits ? null : (
            <Note>
              <Text variant="callout" style={{ color: color.noteInk }}>
                {text}
              </Text>
              {save("noteInk")}
            </Note>
          )}
          {listed ? <DayListOverview accountId={accountId} lessons={lessons} /> : null}
          {Option.match(reading, {
            onNone: () => null,
            onSome: (reading) => <HomeworkRefusals accountId={accountId} reading={reading} />,
          })}
          <TermChangeOverview accountId={accountId} white={refused} />
          <AbsenceOverview accountId={accountId} column={wide} />
        </Arrive>
      </HeroScreen>
      <HomeworkUndo accountId={accountId} covered={lessons.covered} />
      <LessonBeside accountId={accountId} pageUndoes {...lessons.beside} />
    </Banner>
  );
}

/**
 * The banner's words. Past the day the device keeps the entries until it next reaches the server.
 * Then it shows its last step (`SchoolEndedScreen`), or deletes them at once if it can't save them.
 */
const endingText = ({ endsOn, passed, canSave }: OverviewState.Ending) =>
  passed
    ? canSave
      ? "Studienbuch ist an deiner Schule beendet. Sichere deine Einträge jetzt. Beim nächsten Abgleich fragt die App noch einmal; erst mit „Weiter“ werden sie von diesem Gerät gelöscht."
      : "Studienbuch ist an deiner Schule beendet. Beim nächsten Abgleich werden deine Einträge von diesem Gerät gelöscht. Sichere sie vorher auf einem Gerät, auf dem dein Notizbuch geöffnet ist."
    : `Studienbuch endet an deiner Schule am ${DateText.formal(endsOn)}. Sichere vorher deine Einträge.`;

const styles = StyleSheet.create({
  blank: { flex: 1 },
  band: { gap: Tokens.space.lg },
  grow: { flexGrow: 1 },
});
