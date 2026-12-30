import { Frame } from "@stu/ui/Frame";
import { Glyph, Leave, PageBar, type PageBarProps } from "@stu/ui/PageBar";
import { type HeaderAction, HeaderPill } from "@stu/ui/HeaderPill";
import { PageHeader } from "@stu/ui/PageHeader";
import { Pages } from "@stu/ui/Pages";
import { Pill } from "@stu/ui/Pill";
import { Theme } from "@stu/ui/Theme";
import { WaveHero } from "@stu/ui/WaveHero";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { SkyFade } from "@stu/ui/Way";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type Href, useRouter } from "expo-router";
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  type RefObject,
  use,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isIPad } from "./is-ipad.ts";
import { columnEdge } from "./menu-line.ts";
import { MenuLine, menuTitle } from "./MenuLine.tsx";
import { HeaderBack } from "./navigation/HeaderBack.tsx";
import { Navigate } from "./navigation/Navigate.ts";
import { useTabScroll } from "./navigation/useTabScroll.ts";
import { Scroll } from "./scroll-around.ts";
import { OnSecondPage } from "./OnSecondPage.ts";
import { SecondHead } from "./SecondHead.tsx";
import { SecondPage } from "./SecondPage.tsx";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useHeroTop } from "./useHeroTop.ts";
import { useKeptTop } from "./useKeptTop.ts";
import { CornerTaken, useMenuLine } from "./useMenuLine.ts";

/** What a screen can ask of its page. */
export interface Scroller {
  /** Scrolls until `view` is in view, and not at all if it is. */
  readonly reveal: (view: ComponentRef<typeof View>) => void;
  /** How far it is scrolled, and the way there at once. Without a place, to its top. */
  readonly place: () => number;
  readonly go: (place: number | undefined) => void;
}

export interface HeroScreenProps {
  readonly scroller?: Ref<Scroller> | undefined;
  /** Empty only until the page has read what it is called, as a course's. */
  readonly title: string;
  /**
   * The day on the green hero's wave, in place of the subtitle. Only the Übersicht has it; every other
   * screen's title stands on the canvas.
   */
  readonly day?: ReactNode;
  /** Behind the day on the green, such as the holidays' snow. */
  readonly sky?: ReactNode;
  /**
   * On a tablet and a wide page: the footer and the children side by side under the day, each as tall
   * as its content. They meet at the window's middle, where a phone that opens like a book has its crease.
   */
  readonly columns?: boolean;
  /**
   * With a day beside the rail, which shows the name and leads to Profil: the title is only for
   * screen readers, and `aside` stays out.
   */
  readonly unseen?: boolean;
  /** The title names dates, as Meine Woche's: smaller, on one line with `aside`. */
  readonly dates?: boolean;
  /** The title in fewer letters, for the line of iPadOS's menu. */
  readonly short?: string | undefined;
  /**
   * The content takes the height left between the title and the tab bar, from edge to edge, and the
   * screen scrolls only when the content needs more, as Meine Woche's grid.
   */
  readonly fill?: boolean;
  readonly subtitle?: string | undefined;
  /** A button behind the subtitle, such as "Heute" behind the week's name. */
  readonly action?: HeaderAction;
  /** The content column's widest, wider than the usual for the week's grid. */
  readonly maxWidth?: number;
  /** Under the subtitle, such as the sync status. */
  readonly status?: ReactNode;
  /** At the right of the title, such as a subject's sticker or the week's arrows. */
  readonly aside?: ReactNode;
  /** Art at the left of the title, such as the student's initials on Profil. */
  readonly leading?: ReactNode;
  /**
   * Pull to refresh on the phones. The web has none and no button for it either, because the sync
   * engine pulls on its own.
   */
  readonly refresh?: { readonly refreshing: boolean; readonly onRefresh: () => void };
  /**
   * A part as wide as the screen under the cards, such as the homework panel. It runs to the
   * screen's bottom, and the bottom's overscroll takes its colour.
   */
  readonly footer?: { readonly color: string; readonly children: ReactNode };
  /**
   * A screen above the tabs gets "Zurück" above the title on the web and Android, and iOS its
   * native header. Without a screen before it, as after a reload or a deep link, back
   * leads here.
   */
  readonly back?: Href;
  /**
   * The new look's top of a page: `back` as a plain chevron on every platform, and the page's one thing
   * to do at its right. Its route hides iOS's header.
   */
  readonly bar?: Pick<PageBarProps, "action" | "leave"> & {
    /** The title stands on the bar's own line, where the page has half a window's height. */
    readonly titled?: boolean;
  };
  /**
   * The page, or another step in the same place, has a text field of its own, not one in a sheet over
   * it. Without this, iOS's keyboard may cover that field.
   */
  readonly field?: boolean;
  /** Stays above the tabs while the page scrolls, such as the button that ends a step. */
  readonly foot?: ReactNode;
  readonly children?: ReactNode;
}

/**
 * A tab's root screen, and most pages above one: its title and the content under it. The header is
 * content, so it scrolls under the native header and tab bar (design-language.md, section 3, rule 6).
 */
export function HeroScreen(props: HeroScreenProps) {
  const second = OnSecondPage.use();

  return second === undefined || second.whole ? (
    <OwnPage {...props} leave={second?.leave} />
  ) : (
    <BesidePage {...props} {...second} />
  );
}

/** The same as what stands beside a list, whose page has the title and the way back. */
function BesidePage({
  title,
  subtitle,
  leading,
  status,
  bar,
  refresh,
  field,
  foot,
  children,
  arrangement,
  sheet,
  focuses,
}: HeroScreenProps & OnSecondPage.Standing) {
  return (
    <SecondPage arrangement={arrangement} sheet={sheet} refresh={refresh} field={field}>
      <View style={styles.second}>
        <SecondHead
          leading={leading}
          title={title}
          subtitle={subtitle}
          action={bar?.action}
          focuses={focuses}
        />
        {status}
        {children}
        {foot}
      </View>
    </SecondPage>
  );
}

function OwnPage({
  title,
  day,
  sky,
  columns = false,
  unseen = false,
  dates = false,
  short,
  fill = false,
  subtitle,
  action,
  maxWidth = Tokens.layout.contentMaxWidth,
  status,
  aside,
  leading,
  refresh,
  footer,
  back,
  bar,
  field = false,
  foot,
  scroller,
  children,
  leave,
}: HeroScreenProps & {
  /** The way back of a page that took the place of the list and what was beside it. */
  readonly leave: (() => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const wave = day !== undefined;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const cover = useHeroCover(insets.top);
  const scroll = useTabScroll(insets.top);

  const kept = useKeptTop({
    top: insets.top,
    on: !field,
    go: (y) => scroll.current?.scrollTo({ y, animated: false }),
  });

  const { page, onScroll } = useScroller(scroller, scroll, {
    top: Platform.OS === "ios" ? -insets.top : 0,
    onJump: kept.onJump,
  });

  const overCanvas = !wave || cover.overCanvas;
  const { fontScale } = useWindowDimensions();
  const room = Frame.useFrame();
  // A banner above the tabs makes the screen lower than the window.
  const frame = useLayout();
  // Only Meine Woche has dates. On a phone they stand close under the status bar, so the week gets
  // the room.
  const wide = room.width >= Tokens.layout.wideWeek;
  const top = useHeroTop(dates && !wide ? Tokens.space.sm : Tokens.space.lg);

  const line = useMenuLine();
  const edge = columns ? Tokens.layout.wideMargin : columnEdge(room.width, maxWidth);
  const cornerTaken = use(CornerTaken);
  const onBack = back === undefined ? undefined : (leave ?? (() => Navigate.back(router, back)));

  const above =
    line === undefined || leading !== undefined || unseen
      ? undefined
      : menuTitle(line, {
          title: short ?? title,
          label: short === undefined ? undefined : title,
          // The Übersicht's stands on the wave.
          subtitle: wave ? undefined : subtitle,
          back: onBack !== undefined,
          edge,
        });

  // The dates' buttons go with them.
  const datesAbove = dates && above !== undefined;

  return (
    <View ref={page} style={[styles.screen, { backgroundColor: color.canvas }]}>
      {back === undefined || bar !== undefined || leave !== undefined ? null : (
        <HeaderBack to={back} />
      )}
      <TopStatusBar style={overCanvas ? "auto" : "light"} />
      {/* Overscroll above the hero shows the hero's green, as it did in the legacy app. */}
      {wave ? <View style={[styles.overscroll, { backgroundColor: color.hero }]} /> : null}
      {footer === undefined || columns ? null : (
        <View style={[styles.underscroll, { backgroundColor: footer.color }]} />
      )}
      <ScrollView
        ref={scroll}
        style={styles.screen}
        onLayout={fill ? frame.onLayout : undefined}
        contentContainerStyle={[
          fill && Platform.OS === "ios"
            ? {
                minHeight: (frame.layout?.height ?? room.height) - insets.top - insets.bottom,
              }
            : styles.grow,
          { backgroundColor: color.canvas },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        // Else iOS takes the page's own top for a place outside it (`Scroller.go`, `useKeptTop`, `useTabScroll`).
        scrollToOverflowEnabled={scroller !== undefined || isIPad}
        // iPadOS takes a tap on the menu's line for one on the status bar. The way back and the buttons
        // stand there, and each press would also cost a page its place, the one behind it too.
        scrollsToTop={line === undefined}
        // Forms stay reachable above the keyboard, and a tap on a button doesn't only close it. The
        // keyboard of a sheet would move the page behind it too, and React Native then leaves that
        // page's title under the status bar.
        automaticallyAdjustKeyboardInsets={field}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={kept.onScrollBeginDrag}
        onScroll={(event) => {
          kept.onScroll(event);

          if (wave) cover.onScroll(event);
          else onScroll(event);
        }}
        scrollEventThrottle={16}
        refreshControl={
          refresh === undefined || Platform.OS === "web" ? undefined : (
            <RefreshControl
              refreshing={refresh.refreshing}
              onRefresh={refresh.onRefresh}
              tintColor={wave ? "#FFFFFF" : color.accent}
              colors={[color.accent]}
              progressBackgroundColor={color.surface}
            />
          )
        }
      >
        {wave ? (
          <WaveHero
            title={title}
            unseen={unseen}
            wide={columns}
            status={status}
            aside={aside}
            top={unseen ? top + Tokens.space.lg : top}
            above={
              line === undefined || above === undefined
                ? undefined
                : {
                    by: line.height + greetingLift,
                    left: above.left,
                    room: line.room(above.left),
                    size: Math.min(above.size, Tokens.type.greeting.size),
                  }
            }
            onColourEnd={cover.onHeroEnd}
            wave={day}
            sky={sky}
          >
            {columns ? null : children}
          </WaveHero>
        ) : (
          <PageHeader
            title={title}
            titled={line === undefined ? bar?.titled : above !== undefined}
            dates={dates ? { room: datesRoom(room.width), fontScale, wide } : undefined}
            fill={fill}
            subtitle={subtitle}
            action={action}
            status={status}
            aside={datesAbove ? undefined : aside}
            leading={leading}
            back={
              back === undefined || line !== undefined ? undefined : bar !== undefined ? (
                <PageBar
                  action={bar.action}
                  leave={bar.leave}
                  title={bar.titled === true ? title : undefined}
                  color={color.accent}
                  onBack={leave ?? (() => Navigate.back(router, back))}
                />
              ) : leave !== undefined ? (
                <PageBar color={color.accent} onBack={leave} />
              ) : Platform.OS === "ios" ? undefined : (
                <Pill icon="back" label="Zurück" onPress={() => Navigate.back(router, back)} />
              )
            }
            top={above === undefined ? top : 0}
            maxWidth={maxWidth}
          >
            <Scroll value={scroll}>{children}</Scroll>
          </PageHeader>
        )}
        {columns ? (
          <Columns main={footer?.children}>{children}</Columns>
        ) : footer === undefined ? (
          <View style={fill ? styles.endOfFill : styles.end} />
        ) : (
          <View style={[styles.footer, { backgroundColor: color.canvas }]}>{footer.children}</View>
        )}
      </ScrollView>
      {foot === undefined ? null : (
        <>
          <View style={styles.edge}>
            <SkyFade edge="bottom" into={color.canvas} />
          </View>
          <View style={[styles.foot, { paddingBottom: floatingBottom(insets.bottom) }]}>
            {foot}
          </View>
        </>
      )}
      {overCanvas && Platform.OS !== "web" ? (
        <View style={[styles.statusStrip, { height: insets.top, backgroundColor: color.canvas }]} />
      ) : null}
      {line === undefined || wave ? null : (
        <MenuLine
          line={line}
          edge={edge}
          title={above}
          onBack={onBack}
          right={
            datesAbove ? (
              <View style={styles.datesRight}>
                {action === undefined ? null : <HeaderPill action={action} style={styles.pill} />}
                {aside}
              </View>
            ) : bar?.leave !== undefined ? (
              <Leave {...bar.leave} />
            ) : bar?.action === undefined || cornerTaken ? null : (
              <Glyph {...bar.action} color={color.accent} />
            )
          }
        />
      )}
    </View>
  );
}

function Columns({ main, children }: { readonly main: ReactNode; readonly children: ReactNode }) {
  const frame = Frame.useFrame();
  const { fontScale } = useWindowDimensions();
  const { first } = Pages.split(frame, "Beside");
  const { left, right } = useSafeAreaInsets();
  const width = Math.max(first.width, headed * Math.max(1, fontScale));

  return (
    <View style={[styles.columns, { marginLeft: left, marginRight: right }]}>
      <Frame.Provider value={{ width, height: frame.height }}>
        <View style={[styles.main, { width: width - Tokens.layout.wideMargin - gap / 2 }]}>
          {main}
        </View>
      </Frame.Provider>
      <Frame.Provider value={{ width: frame.width - width, height: frame.height }}>
        <View style={styles.side}>{children}</View>
      </Frame.Provider>
    </View>
  );
}

/** Above a part that came into view, so what stands before it shows too. */
const above = Tokens.space.xxxl + Tokens.space.xxl;

/** What `HeroScreenProps.scroller` does, for the page around the scroll view. */
export function useScroller(
  scroller: Ref<Scroller> | undefined,
  scroll: RefObject<ScrollViewInstance | null>,
  {
    top,
    onJump,
  }: {
    /** Where its top is: iOS starts a scroll view below the status bar, at less than nothing. */
    readonly top: number;
    readonly onJump: (y: number) => void;
  },
) {
  const jumps = useStableCallback(onJump);
  const still = useReducedMotion();
  const page = useRef<ComponentRef<typeof View>>(null);
  const offset = useRef(top);

  useImperativeHandle(
    scroller,
    () => ({
      place: () => offset.current,
      go: (y = top) => {
        offset.current = y;
        jumps(y);
        scroll.current?.scrollTo({ y, animated: false });
      },
      reveal: (view) => {
        const room = page.current?.getBoundingClientRect();
        const part = view.getBoundingClientRect();

        if (room === undefined || (part.top >= room.top && part.bottom <= room.bottom)) return;

        // All of it, also in a page hardly taller than itself.
        const before = Math.max(0, Math.min(above, room.height - part.height));

        const y = Math.max(0, offset.current + part.top - room.top - before);

        jumps(y);
        scroll.current?.scrollTo({ y, animated: !still });
      },
    }),
    [scroll, still, top, jumps],
  );

  return {
    page,
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = nativeEvent.contentOffset.y;
    },
  };
}

/**
 * Whether the hero's colour has scrolled out from under the status bar, which is `statusBar` points
 * tall. Pass `onHeroEnd` to the hero's `onColourEnd` and `onScroll` to the scroll view. Then a strip
 * of canvas keeps the status bar readable and Android's status bar text turns dark. iOS 27 runs on
 * UIScene, where React Native can't set that style, so it follows the appearance.
 */
export function useHeroCover(statusBar: number) {
  const [heroBottom, setHeroBottom] = useState(Number.POSITIVE_INFINITY);
  const [overCanvas, setOverCanvas] = useState(false);

  return {
    overCanvas,
    onHeroEnd: (y: number) => setHeroBottom(y),
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const covered = event.nativeEvent.contentOffset.y + statusBar > heroBottom;

      if (covered !== overCanvas) setOverCanvas(covered);
    },
  };
}

/**
 * How far a button that floats over the content stands from the screen's bottom. Only iOS draws its
 * tab bar over the screen, and counts it into the safe area's `inset`.
 */
export const floatingBottom = (inset: number) =>
  Platform.select({ ios: inset + Tokens.space.md, default: Tokens.space.lg });

/** The dates' line beside the two arrows, which end at the week's grid. */
const datesRoom = (width: number) =>
  width - Tokens.layout.margin - Tokens.space.xs - 2 * 44 - Tokens.space.sm;

/** Between the two columns, with the window's middle in it. */
const gap = Tokens.space.xxl;

/**
 * The first column at least, so "Hausaufgaben" and "12 offen" stand on one line. Only beside a rail and in
 * a window just wide enough does that move the gap off the window's middle.
 */
const headed = 400;

/** Puts the middle of the greeting's own line on the middle of the menu's. */
const greetingLift = 2;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  datesRight: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  // It stands at the foot of its 44 points.
  pill: { top: -Tokens.space.sm },
  second: {
    width: "100%",
    maxWidth: Tokens.layout.contentMaxWidth,
    alignSelf: "center",
    gap: Tokens.space.lg,
  },
  grow: { flexGrow: 1 },
  overscroll: { position: "absolute", top: 0, left: 0, right: 0, height: "50%" },
  underscroll: { position: "absolute", bottom: 0, left: 0, right: 0, height: "50%" },
  footer: { flexGrow: 1, marginTop: Tokens.space.lg },
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingTop: Tokens.space.xl,
    paddingBottom: Tokens.space.xxl,
  },
  main: {
    // On the line of the day's words above it.
    marginLeft: Tokens.layout.wideMargin,
    marginRight: gap / 2,
    borderRadius: Tokens.radius.panel,
    overflow: "hidden",
  },
  side: { flex: 1, paddingLeft: gap / 2, paddingRight: Tokens.layout.wideMargin },
  end: { height: Tokens.space.xxl },
  // Over the end of what scrolls above the foot.
  edge: { height: 0, pointerEvents: "none" },
  foot: {
    width: "100%",
    maxWidth: Tokens.layout.contentMaxWidth,
    alignSelf: "center",
    paddingTop: Tokens.space.sm,
    paddingHorizontal: Tokens.layout.margin,
  },
  endOfFill: { height: Tokens.space.sm },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
