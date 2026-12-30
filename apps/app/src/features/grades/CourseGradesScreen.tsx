import { useAtomValue } from "@effect/atom-react";
import { Subject } from "@stu/domain-ui/grade/SubjectScale";
import { Theme } from "@stu/ui/Theme";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { useLeadsBeside } from "../../ui/useSecond.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";
import { useCoursePage } from "./useCoursePage.tsx";

/**
 * A course's page, one level below Noten (D83), with "Note eintragen". Where two pages fit, it stands
 * beside the courses, whose screen has both.
 */
export function CourseGradesScreen() {
  const { courseId, halbjahr } = useLocalSearchParams<{ courseId: string; halbjahr?: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Noten" back={GradesRoutes.tab} bar={{}} />,
    onSome: (accountId) => (
      <AccountCourse accountId={accountId} courseId={courseId} termId={halbjahr} />
    ),
  });
}

interface CourseProps {
  readonly accountId: string;
  readonly courseId: string;
  readonly termId: string | undefined;
}

function AccountCourse(props: CourseProps) {
  const { color } = Theme.useTheme();
  const status = useAtomValue(GradesState.screen(props.accountId));

  return Option.match(status, {
    onNone: () => <View style={[styles.blank, { backgroundColor: color.canvas }]} />,
    onSome: (screen) => <Course {...props} screen={screen} />,
  });
}

function Course({
  screen,
  ...props
}: CourseProps & {
  readonly screen: GradesState.Screen;
}) {
  const { accountId, courseId } = props;
  const router = useRouter();
  const refresh = DeviceStatus.useRefresh(accountId);
  const { course, term, content, action } = useCoursePage({ ...props, screen });

  // Back to the list where it lies below, with its place in it.
  useLeadsBeside(Option.isSome(course), () =>
    router.dismissTo(GradesRoutes.beside(courseId, Option.getOrUndefined(term)?.id)),
  );

  return (
    <HeroScreen
      title={Option.match(course, { onNone: () => "Noten", onSome: (each) => each.subject })}
      subtitle={Option.getOrUndefined(Option.map(term, (each) => each.name))}
      leading={Option.getOrUndefined(
        Option.map(course, (each) => (
          <View aria-hidden>
            <Subject mark={each.mark} size={76} />
          </View>
        )),
      )}
      bar={{ action }}
      back={GradesRoutes.tab}
      status={<OfflineChip offline={screen.offline} />}
      refresh={refresh}
    >
      {Option.match(screen.reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {content}
    </HeroScreen>
  );
}

const styles = StyleSheet.create({ blank: { flex: 1 } });
