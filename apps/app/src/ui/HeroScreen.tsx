import { PageBar, type PageBarProps } from "@stu/ui/PageBar";
import { type HeaderAction, PageHeader } from "@stu/ui/PageHeader";
import { Pill } from "@stu/ui/Pill";
import { Theme } from "@stu/ui/Theme";
import { WaveHero } from "@stu/ui/WaveHero";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { type Href, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isIPad } from "./is-ipad.ts";
import { HeaderBack } from "./navigation/HeaderBack.tsx";
import { Navigate } from "./navigation/Navigate.ts";
import { useTabScroll } from "./navigation/useTabScroll.ts";
import { Scroll } from "./scroll-around.ts";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useClearTop } from "./useClearTop.ts";

export interface HeroScreenProps {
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
   * as its content.
   */
  readonly columns?: boolean;
  /**
   * With a day beside the rail, which shows the name and leads to Profil: the title is only for
   * screen readers, and `aside` stays out.
   */
  readonly unseen?: boolean;
  /** The title names dates, as Meine Woche's: smaller, on one line with `aside`. */
  readonly dates?: boolean;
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
  readonly bar?: Pick<PageBarProps, "action">;
  /**
   * The page, or another step in the same place, has a text field of its own, not one in a sheet over
   * it. Without this, an iPad's keyboard may cover that field.
   */
  readonly field?: boolean;
  readonly children?: ReactNode;
}

/**
 * A tab's root screen, and most pages above one: its title and the content under it. The header is
 * content, so it scrolls under the native header and tab bar (design-language.md, section 3, rule 6).
 */
export function HeroScreen({
  title,
  day,
  sky,
  columns = false,
  unseen = false,
  dates = false,
  fill = false,
  subtitle,
  action,
  maxWidth,
  status,
  aside,
  leading,
  refresh,
  footer,
  back,
  bar,
  field = false,
  children,
}: HeroScreenProps) {
  const { color } = Theme.useTheme();
  const wave = day !== undefined;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const cover = useHeroCover(insets.top);
  const scroll = useTabScroll();
  const overCanvas = !wave || cover.overCanvas;
  const window = useWindowDimensions();
  // A banner above the tabs makes the screen lower than the window.
  const frame = useLayout();
  // On a phone the dates stand close under the status bar, so the week gets the room.
  const wide = window.width >= Tokens.layout.wideBreakpoint;
  const top = useHeroTop(dates && !wide ? Tokens.space.sm : Tokens.space.lg);

  return (
    <View style={[styles.screen, { backgroundColor: color.canvas }]}>
      {back === undefined || bar !== undefined ? null : <HeaderBack to={back} />}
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
                minHeight: (frame.layout?.height ?? window.height) - insets.top - insets.bottom,
              }
            : styles.grow,
          { backgroundColor: color.canvas },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        // Forms stay reachable above the keyboard, and a tap on a button doesn't only close it. The
        // keyboard of a sheet would move the page behind it too, and React Native then leaves that
        // page's title under the dots of an iPad's window.
        automaticallyAdjustKeyboardInsets={field || !isIPad}
        keyboardShouldPersistTaps="handled"
        onScroll={wave ? cover.onScroll : undefined}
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
            onColourEnd={cover.onHeroEnd}
            wave={day}
            sky={sky}
          >
            {columns ? null : children}
          </WaveHero>
        ) : (
          <PageHeader
            title={title}
            dates={
              dates
                ? { room: datesRoom(window.width), fontScale: window.fontScale, wide }
                : undefined
            }
            fill={fill}
            subtitle={subtitle}
            action={action}
            status={status}
            aside={aside}
            leading={leading}
            back={
              back === undefined ? undefined : bar !== undefined ? (
                <PageBar {...bar} color={color.accent} onBack={() => Navigate.back(router, back)} />
              ) : Platform.OS === "ios" ? undefined : (
                <Pill icon="back" label="Zurück" onPress={() => Navigate.back(router, back)} />
              )
            }
            top={top}
            maxWidth={maxWidth}
          >
            <Scroll value={scroll}>{children}</Scroll>
          </PageHeader>
        )}
        {columns ? (
          <View style={styles.columns}>
            <View style={styles.main}>{footer?.children}</View>
            <View style={styles.side}>{children}</View>
          </View>
        ) : footer === undefined ? (
          <View style={fill ? styles.endOfFill : styles.end} />
        ) : (
          <View style={[styles.footer, { backgroundColor: color.canvas }]}>{footer.children}</View>
        )}
      </ScrollView>
      {overCanvas && Platform.OS !== "web" ? (
        <View style={[styles.statusStrip, { height: insets.top, backgroundColor: color.canvas }]} />
      ) : null}
    </View>
  );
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
 * The space above a screen's title. iOS insets the scroll view below the status bar itself, but not
 * below the dots of an iPad's window (`useClearTop`).
 */
export function useHeroTop(space: number) {
  const { top } = useSafeAreaInsets();
  const clear = useClearTop();

  return Platform.select({ android: clear + space, default: clear - top + space });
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

const styles = StyleSheet.create({
  screen: { flex: 1 },
  grow: { flexGrow: 1 },
  overscroll: { position: "absolute", top: 0, left: 0, right: 0, height: "50%" },
  underscroll: { position: "absolute", bottom: 0, left: 0, right: 0, height: "50%" },
  footer: { flexGrow: 1, marginTop: Tokens.space.lg },
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Tokens.layout.wideMargin,
    paddingHorizontal: Tokens.layout.wideMargin,
    paddingTop: Tokens.space.xl,
    paddingBottom: Tokens.space.xxl,
  },
  // The prototype's 1.5 to 1.
  main: { flex: 3, borderRadius: Tokens.radius.panel, overflow: "hidden" },
  side: { flex: 2 },
  end: { height: Tokens.space.xxl },
  endOfFill: { height: Tokens.space.sm },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
