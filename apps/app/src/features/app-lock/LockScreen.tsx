import { useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Drop } from "@stu/ui/Drop";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { NotebookCover, opens as coverOpens } from "../../ui/NotebookCover.tsx";
import { NotebookLock } from "../../ui/NotebookLock.tsx";
import { SkyText } from "../../ui/Scene.tsx";
import { AccountState } from "../account/AccountState.ts";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { AppLockState } from "./AppLockState.ts";

const sentence: Record<Exclude<DeviceOwner.Refused["reason"], "cancelled">, string> = {
  "no-lock":
    "Auf diesem Gerät ist keine Displaysperre mehr eingerichtet. Richte sie wieder ein, um Studienbuch zu entsperren.",
  lockout: "Zu viele Versuche. Entsperre zuerst dein Gerät, dann versuch es noch mal.",
  failed: "Entsperren hat nicht geklappt. Versuch es noch mal.",
};

/** Milliseconds from the lock coming off to the cover opening, and to the green going at its end. */
const after = { cover: 130, green: coverOpens };

/**
 * The closed notebook, with nothing of the account on it, no name either. Once `confirmed` it opens on
 * the app behind it, and nothing on it can be pressed. Who can't unlock signs out, which deletes only
 * this device's copy. At a school's end that is the last one, so only its owner gets past.
 */
export function LockScreen({ confirmed }: { readonly confirmed: boolean }) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const [result, unlock] = useAtom(AppLockState.unlock);
  const [opens, opened] = useAtom(AppLockState.opens);
  const failures = useAtomValue(AppLockState.failures);
  const lastCopy = Option.isSome(useAtomValue(AccountState.heldAtSchoolEnd));
  const room = useLayout();

  useAtomMount(AppLockState.askOnShow);
  useLockHaptic(opens, failures);

  const problem = Option.flatMap(AsyncResult.error(result), (error) =>
    error.reason === "cancelled" ? Option.none() : Option.some(sentence[error.reason]),
  );

  return (
    <View
      aria-hidden={confirmed}
      pointerEvents={confirmed ? "box-only" : "auto"}
      style={styles.screen}
    >
      <Drop
        way="away"
        falls={opens}
        delay={after.green}
        onGone={() => opened()}
        style={[StyleSheet.absoluteFill, { backgroundColor: color.hero }]}
      />
      <StatusBar style="light" />
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the lock screen has no header or tab bar to scroll under. */}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + Tokens.space.xl,
            paddingBottom: Math.max(insets.bottom, Tokens.space.lg),
          },
        ]}
      >
        <View style={styles.column}>
          <Drop way="away" falls={opens} delay={after.cover}>
            <Heading variant="step" accessibilityRole="header" aria-level={1} style={styles.title}>
              Studienbuch ist gesperrt
            </Heading>
            <View style={styles.line}>
              {Option.match(problem, {
                onNone: () => (
                  <SkyText>Entsperre es, um deinen Plan und dein Notizbuch zu sehen.</SkyText>
                ),
                // Anew for each try, so a screen reader hears that the same thing happened again.
                onSome: (text) => (
                  <Alert key={failures} announcement={text}>
                    <SkyText>{text}</SkyText>
                  </Alert>
                ),
              })}
            </View>
          </Drop>
          <View aria-hidden onLayout={room.onLayout} style={styles.room}>
            {/* Out of the flow, or its own height would keep the room open when a longer text needs it. */}
            <View style={StyleSheet.absoluteFill}>
              <ClosedNotebook room={room.layout?.height ?? 0} opens={opens} failures={failures} />
            </View>
          </View>
          <Drop way="away" falls={opens} delay={after.cover} style={styles.foot}>
            <Button
              kind="sky"
              large
              block
              label="Entsperren"
              busy={result.waiting}
              onPress={() => unlock()}
            />
            {lastCopy ? null : (
              <View style={styles.signOut}>
                <SignOutButton offerCard={false} link atFoot />
              </View>
            )}
          </Drop>
        </View>
      </ScrollView>
    </View>
  );
}

/** One firm haptic as the lock falls off, and one each time it holds. */
export function useLockHaptic(opens: boolean, failures: number) {
  const haptic = useHaptics();

  useEffect(() => {
    if (opens || failures > 0) haptic("firm");
  }, [opens, failures, haptic]);
}

/** The notebook in the `room` the words and buttons leave it. Too little, and it isn't there. */
function ClosedNotebook({
  room,
  opens,
  failures,
}: {
  readonly room: number;
  readonly opens: boolean;
  readonly failures: number;
}) {
  const height = Math.min(room, 400);
  const size = Math.min(132, height - label - Tokens.space.lg);

  if (size < 64) return null;

  return (
    <NotebookCover
      opened={opens}
      delay={after.cover}
      height={height}
      over={<NotebookLock size={size} up={(height - label) / 2} falls={opens} shakes={failures} />}
    >
      {/* A picture of the title above it. Grown with the text, the word would no longer fit. */}
      <Text variant="title1" weight="black" allowFontScaling={false} style={styles.name}>
        Studienbuch
      </Text>
    </NotebookCover>
  );
}

/** From the cover's top to its label's end. */
const label = 94;

const styles = StyleSheet.create({
  // Over the app, which mounts beside it once the owner confirmed.
  screen: { ...StyleSheet.absoluteFill, zIndex: 1 },
  content: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Tokens.layout.margin,
  },
  column: { flexGrow: 1, justifyContent: "center", width: "100%", maxWidth: 448 },
  // One line at 390 points.
  title: { color: "#FFFFFF", fontSize: 28, lineHeight: 36, letterSpacing: -0.8 },
  // Two lines, so the notebook stays put when a short sentence takes the place of a long one.
  line: { minHeight: 50, marginTop: Tokens.space.xs },
  // What the words leave over, and on a tablet no more, so the button stays near the notebook. The
  // lock falls across the button.
  room: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    maxHeight: 560,
    zIndex: 1,
    marginVertical: Tokens.space.lg,
  },
  name: { textAlign: "center" },
  foot: { gap: Tokens.space.sm },
  signOut: { alignItems: "center" },
});
