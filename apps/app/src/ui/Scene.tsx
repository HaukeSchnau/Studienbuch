import { Frame } from "@stu/ui/Frame";
import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Heading } from "@stu/ui/Heading";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useLayout } from "@stu/ui/useLayout";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { SkyFade, Way } from "@stu/ui/Way";
import { DayArt } from "@stu/domain-ui/timetable/DayArt";
import * as Option from "effect/Option";
import { useCanGoBack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  type ComponentRef,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Image,
  type LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import appIcon from "../../assets/icon.png";
import { useInPlaceOfTabs } from "./InPlaceOfTabs.tsx";
import { KeyboardRoom, useFieldInView, useRoomHeight } from "./KeyboardRoom.tsx";
import { Links } from "./Links.ts";
import { Scroll } from "./scroll-around.ts";
import { useClearTop } from "./useClearTop.ts";
import { Walk } from "./Walk.ts";

export interface SceneProps {
  /** Where the backpack stands. Without one it stays where the last scene left it. */
  readonly step?: Walk.Step | undefined;
  /**
   * False where nobody is on their way in, and where the backpack is the content, so the wave has none.
   */
  readonly walks?: boolean;
  readonly title?: string;
  /** A sentence under the title, in white. */
  readonly lead?: ReactNode;
  /** The app's icon and name above the title, where someone arrives who has to see where they are. */
  readonly named?: boolean;
  /** Inside a layout that brings its own main landmark. */
  readonly inMain?: boolean;
  /** The step's main button, on the ground below the wave. */
  readonly action?: ReactNode;
  /**
   * What the last press of the button ran into, right above it, so it's in view wherever the content
   * stands: on a small phone the student otherwise saw nothing happen.
   */
  readonly problem?: ReactNode;
  readonly children?: ReactNode;
  /**
   * The way out at the top right, such as "Abmelden". It stands there on every step and never scrolls,
   * so a step that changes can't move it under a press.
   */
  readonly corner?: ReactNode;
  /** Below everything else, such as the test accounts of a preview. The wave makes no room for it. */
  readonly extra?: ReactNode;
}

/**
 * A step before the app proper: green sky, the wave as the way with the backpack on it, and the main
 * button on the ground below. White on the green reaches 3.2:1, so only `SkyText` and its like stand
 * there; anything smaller belongs on a `Paper`. Where the content needs the room, the wave gives way
 * first, then the content scrolls, and the button stays.
 */
export function Scene({
  step,
  walks = true,
  title,
  lead,
  named = false,
  inMain = false,
  action,
  problem,
  children,
  corner,
  extra,
}: SceneProps) {
  const { color } = Theme.useTheme();
  const { width } = Frame.useFrame();
  const insets = useSafeAreaInsets();
  const top = useClearTop();
  const router = useRouter();
  const placed = useInPlaceOfTabs();
  const back = useCanGoBack() && Platform.OS === "ios" && !placed;
  const { backpack, ...stretch } = Walk.useStretch(step, walks);
  const got = Walk.useGot(step);
  const content = useLayout();
  const typing = useFieldInView();
  // A short screen keeps only the button in place, and the links scroll along.
  const short = useShort();
  // At large text a button that stays would leave no room for what it's about, so everything scrolls.
  const large = useWindowDimensions().fontScale >= Tokens.layout.largeTextAtFontScale;

  const said = useProblemInView(typing.ref);

  const foot = (
    <View style={styles.foot}>
      {large ? <View onLayout={said.onProblem}>{problem}</View> : problem}
      {action}
    </View>
  );

  return (
    <KeyboardRoom style={[styles.scene, { backgroundColor: color.hero }]}>
      <StatusBar style="light" />
      {corner === undefined ? null : (
        <View style={[styles.column, styles.corner, { marginTop: top + Tokens.space.xs }]}>
          {corner}
        </View>
      )}
      <View style={[styles.edge, { marginTop: corner === undefined ? top : 0 }]}>
        <SkyFade edge="top" />
      </View>
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the way in has no header or tab bar to scroll under. */}
      <ScrollView
        {...typing}
        style={[
          styles.sky,
          extra === undefined || content.layout === undefined
            ? null
            : { height: content.layout.y + content.layout.height },
        ]}
        contentContainerStyle={[
          styles.fills,
          corner === undefined ? styles.content : styles.belowCorner,
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View
          role={inMain ? undefined : "main"}
          onLayout={content.onLayout}
          style={[styles.column, extra === undefined ? styles.fills : null]}
        >
          {back ? <BackButton onPress={() => router.back()} /> : null}
          {named ? <Named /> : null}
          {title === undefined ? null : <Title>{title}</Title>}
          {lead === undefined ? null : <SkyText style={styles.lead}>{lead}</SkyText>}
          <Scroll value={typing.ref}>{children}</Scroll>
          {large ? (
            <View
              onLayout={said.onFoot}
              style={[styles.footInContent, { backgroundColor: color.canvas }]}
            >
              {foot}
            </View>
          ) : null}
          {short || large ? (
            <View style={styles.legalInContent}>
              <Legal onSky />
            </View>
          ) : null}
        </View>
        {extra === undefined ? null : <View style={styles.column}>{extra}</View>}
      </ScrollView>
      <Way width={width} {...stretch}>
        {Option.match(got, {
          onNone: () => null,
          onSome: (art) => (
            <Arrive from="packed" duration={Walk.packs} style={styles.got}>
              <Drawing xml={art} size="100%" />
            </Arrive>
          ),
        })}
        {backpack === "none" ? null : backpack === "leaps" ? (
          <Arrive from="leap" duration={Walk.leaps}>
            <Drawing xml={DayArt.bag} size="100%" />
          </Arrive>
        ) : (
          <Drawing xml={DayArt.bag} size="100%" />
        )}
      </Way>
      <View
        style={[
          styles.ground,
          {
            backgroundColor: color.canvas,
            paddingBottom: Math.max(insets.bottom, short ? Tokens.space.md : Tokens.space.xs),
          },
        ]}
      >
        <View style={styles.column}>
          {large ? null : foot}
          {short || large ? null : <Legal />}
        </View>
      </View>
    </KeyboardRoom>
  );
}

/**
 * Where the foot scrolls along, a problem can appear below what the student sees, as after the keyboard
 * sent a form. The scene then scrolls to it.
 */
export function useProblemInView(scroll: RefObject<ComponentRef<typeof ScrollView> | null>) {
  const at = useRef({ foot: 0, height: 0 });
  const still = useReducedMotion();

  return {
    onFoot: ({ nativeEvent }: LayoutChangeEvent) => {
      at.current.foot = nativeEvent.layout.y;
    },
    onProblem: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      const appears = layout.height > at.current.height;
      at.current.height = layout.height;

      if (appears) scroll.current?.scrollTo({ y: at.current.foot, animated: !still });
    },
  };
}

/**
 * What a choice opens at the end of a step. The step scrolls on to it: on a short phone it opens behind
 * the button, and a student who picked "PDF" would never see where to get it.
 */
export function Opened({ children }: { readonly children: ReactNode }) {
  const scroll = useContext(Scroll);
  const still = useReducedMotion();

  return <View onLayout={() => scroll.current?.scrollToEnd({ animated: !still })}>{children}</View>;
}

/** Whether the screen is short, as a small phone's is or any phone's above its keyboard. */
export const useShort = () => useRoomHeight() < shortBelow;

/**
 * Whether the screen is so short that a drawing goes, as on a small phone with its display zoomed, 320 by
 * 568 points. What the student has to press would otherwise start below the edge.
 */
export const useVeryShort = () => useRoomHeight() < 600;

/** How long a wait shows only the way, in ms. Most end sooner. */
const patience = 400;

/** Whether a wait has lasted long enough to say so, `after` ms. */
export function useSaidWait(after = patience) {
  const [said, say] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => say(true), after);

    return () => clearTimeout(timer);
  }, [after]);

  return said;
}

/**
 * What a gate shows while it reads what comes next: on the way in the way itself, so nothing goes blank
 * between two steps, and nothing at the app's own start.
 */
export function SceneWait() {
  return Walk.useUnderway() ? <Waits /> : null;
}

/**
 * What stays where a scene was while its page leaves for the tabs. The phones slide the page away, and
 * without this it would be an empty one.
 */
export function SceneLeaves() {
  return Walk.useShown() ? <Waits /> : null;
}

function Waits() {
  const said = useSaidWait();

  return <Scene title={said ? "Einen Moment …" : undefined} />;
}

/** White text on the green, of 19 points in heavy type, the smallest that stands there. */
export function SkyText({ style, ...props }: Omit<React.ComponentProps<typeof Text>, "variant">) {
  return <Text variant="sky" {...props} style={[styles.white, style]} />;
}

/** The step's title takes the focus as it arrives, so a screen reader announces the step. */
function Title({ children }: { readonly children: string }) {
  const focus = useFocusOnMount();
  const { width } = Frame.useFrame();

  return (
    <View
      ref={focus}
      accessible
      accessibilityRole="header"
      accessibilityLabel={children}
      tabIndex={-1}
      style={styles.titled}
    >
      <Heading variant="step" style={[styles.title, width < narrow ? styles.narrowTitle : null]}>
        {children}
      </Heading>
    </View>
  );
}

/** The app's icon and name, small. */
function Named() {
  return (
    <View style={styles.named}>
      <Image source={appIcon} accessibilityIgnoresInvertColors style={styles.icon} />
      <SkyText>Studienbuch</SkyText>
    </View>
  );
}

/**
 * The step's content, coming in from the right, as the way goes on there. With an `art`, such as
 * `SceneArt.plane`, it stands in the middle of the sky under that drawing, for a step with little to say.
 */
export function SceneBody({
  art,
  children,
}: {
  readonly art?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Arrive
      from="side"
      duration={380}
      delay={60}
      style={[styles.body, art === undefined ? null : styles.middle]}
    >
      {art === undefined ? null : <Art xml={art} />}
      {children}
    </Arrive>
  );
}

/** A decoration, so on a short screen it gives way to the words, as `KeyRing` does. */
function Art({ xml }: { readonly xml: string }) {
  const short = useShort();

  return useVeryShort() ? null : (
    <View style={styles.art}>
      <Drawing xml={xml} size={short ? 88 : 168} />
    </View>
  );
}

/**
 * Impressum and Datenschutz from the landing page. The browser opens them in a new tab, so a
 * half-typed form stays where it was; the phones open them in the browser.
 */
function Legal({ onSky = false }: { readonly onSky?: boolean }) {
  const { color } = Theme.useTheme();

  return Links.legal.length === 0 ? null : (
    <View style={styles.legal}>
      {Links.legal.map((page) => (
        <Press
          key={page.path}
          accessibilityRole="link"
          {...Links.press(page.href)}
          style={({ pressed }) => [styles.legalLink, pressed ? styles.pressed : null]}
        >
          {onSky ? (
            <SkyText>{page.label}</SkyText>
          ) : (
            <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
              {page.label}
            </Text>
          )}
        </Press>
      ))}
    </View>
  );
}

/** The round button back to the previous step, on iOS, which has no other way back. */
function BackButton({ onPress }: { readonly onPress: () => void }) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Zurück"
      hitSlop={8}
      onPress={onPress}
      style={styles.back}
    >
      <Icon name="back" color={Tokens.color.light.ink} size={24} />
    </Press>
  );
}

/** Below this height the button and the links would take a third of the screen. */
const shortBelow = 700;

/** Below this width a title of two words goes on two lines at its full size. */
const narrow = 360;

/** The content's width with its margins, as on the phone the scene is drawn for. */
export const skyColumn = 393;

const styles = StyleSheet.create({
  scene: { flex: 1 },
  // As tall as its content where there is room, and it scrolls once the wave gave all it can.
  sky: { flexGrow: 1, flexShrink: 1, flexBasis: "auto" },
  // As tall as the sky, so a step can let something grow into what its text leaves.
  fills: { flexGrow: 1 },
  content: { paddingTop: Tokens.space.lg },
  // The room `SkyFade` needs, or it would lie over the title before anything scrolled.
  belowCorner: { paddingTop: Tokens.space.md },
  corner: { alignItems: "flex-end" },
  // Over the scroll view's top. What scrolls away ends there, below the status bar's white signs.
  edge: { height: 0, zIndex: 1, pointerEvents: "none" },
  column: {
    width: "100%",
    maxWidth: skyColumn,
    alignSelf: "center",
    paddingHorizontal: Tokens.layout.margin,
  },
  // Its last line ends where the fade above the wave begins.
  body: {
    marginTop: Tokens.space.md,
    gap: Tokens.space.md,
    paddingBottom: Tokens.space.lg + Tokens.space.xs,
  },
  middle: { flexGrow: 1, justifyContent: "center" },
  art: { alignItems: "center" },
  // Behind the backpack, so it disappears into it.
  got: StyleSheet.absoluteFill,
  ground: { paddingTop: Tokens.space.sm },
  white: { color: "#FFFFFF" },
  // Room for the words' own box, so the browser's focus ring is one shape (`SheetHeading`).
  titled: { paddingVertical: Tokens.space.xs, marginVertical: -Tokens.space.xs },
  // The drawing's spacing, with which "Was hast du gewählt?" is one line at 390 points.
  title: { color: "#FFFFFF", letterSpacing: -0.8 },
  narrowTitle: { fontSize: 26, lineHeight: 34 },
  lead: { marginTop: Tokens.space.xs },
  named: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.sm,
    marginBottom: Tokens.space.md,
  },
  icon: { width: 28, height: 28, borderRadius: 7 },
  legal: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    columnGap: Tokens.space.xl,
  },
  // A column's children shrink only when told, and a long problem gives the button no less room.
  foot: { gap: Tokens.space.sm },
  // Its own piece of ground, as nothing of the foot is readable on the green.
  footInContent: {
    marginBottom: Tokens.space.lg,
    padding: Tokens.space.md,
    borderRadius: 34,
  },
  // Ends where the fade above the wave begins.
  legalInContent: { paddingBottom: Tokens.space.lg + Tokens.space.xs },
  legalLink: { minHeight: Tokens.layout.minTarget, justifyContent: "center", cursor: "pointer" },
  back: {
    width: 44,
    height: 44,
    marginBottom: Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
  },
  pressed: { opacity: 0.6 },
});
