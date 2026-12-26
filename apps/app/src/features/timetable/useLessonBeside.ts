import { Frame } from "@stu/ui/Frame";
import { Pages } from "@stu/ui/Pages";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useIsFocused, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { CommonActions, useNavigationState } from "expo-router/react-navigation";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import type { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePages } from "../../ui/TwoPages.tsx";
import { useWayBack } from "../../ui/useWayBack.ts";
import { LessonFlight } from "./LessonFlight.ts";
import { TimetableRoutes } from "./TimetableRoutes.ts";

// Where two pages fit, a lesson's sheet rises over the half of the page that wasn't tapped, and the
// address of the Übersicht or the week keeps which (`?stunde=`). On a phone it is a sheet of its own over
// the page. These hooks lead from one to the other.

/** What was tapped, on the page and without its lift. */
interface Tapped extends Pages.Across {
  readonly bottom: number;
}

/** A lesson that was pressed, or found in the address, whose place then is measured. */
interface Asked {
  readonly id: string;
  readonly tapped: Tapped | undefined;
  /** The page's size as it was measured. */
  readonly width: number;
  readonly height: number;
}

export interface Lying extends Asked {
  /** One for each time a sheet opens, so the same lesson opened again is a new one. */
  readonly round: number;
  readonly place: Pages.Across;
  /** Another one lay in this place. */
  readonly replaces: boolean;
  readonly leaves: boolean;
}

/** The lessons of a tab's first page: their places, what a tap on one does, and the sheet beside. */
export function useLessonBeside() {
  const router = useRouter();
  const focused = useIsFocused();
  const pages = usePages();
  const frame = Frame.useFrame();
  const { width, height } = frame;
  const insets = useSafeAreaInsets();
  const { layout, onLayout } = useLayout();
  const page = useRef<ComponentRef<typeof View>>(null);
  const { stunde } = useLocalSearchParams<{ stunde?: string }>();
  const chosen = pages === "One" ? undefined : stunde;

  const [asked, setAsked] = useState<Asked | undefined>(undefined);
  const [lying, setLying] = useState<Lying | undefined>(undefined);
  const [sheet, setSheet] = useState(0);

  const clear = () => router.setParams({ stunde: undefined });
  const row = useWayBack(chosen === undefined ? undefined : clear);

  const tall = layout?.height ?? height;
  const below = pages === "Below";

  // The page moves up under a sheet below it that would hide the lesson.
  const lifted =
    !below || lying?.tapped === undefined
      ? 0
      : Math.max(0, lying.tapped.bottom + Tokens.space.md - (tall - sheet));

  const lift = lying?.leaves === false ? lifted : 0;

  const { perches, open, placeOf } = LessonFlight.useLessonPlaces({
    // It was asked for before it was drawn, so it is measured now.
    onPlaced: (id) =>
      setAsked((last) => (last?.id === id && last.tapped === undefined ? undefined : last)),
    // Closing begins with the page still lifted, and the sticker lands once it is down.
    down: () => (lying?.leaves === true ? lifted : 0),
  });

  const ask = useStableCallback((id: string) => {
    const at = placeOf(id);
    const around = page.current?.getBoundingClientRect();

    setAsked({
      id,
      width,
      height,
      tapped:
        at === undefined || around === undefined
          ? undefined
          : {
              left: at.x - around.x - insets.left,
              width: at.width,
              bottom: at.y + at.height - around.y + lift,
            },
    });
  });

  // Not tapped here, as after a reload or an unfolding, or the page has another size by now. A tab that
  // isn't shown has no places.
  const drawn = layout !== undefined && focused;

  useEffect(() => {
    const known = asked?.id === chosen && asked?.width === width && asked.height === height;

    return chosen === undefined || known || !drawn ? undefined : soon(() => ask(chosen));
  }, [chosen, asked, width, height, drawn, ask]);

  if (pages === "One") {
    if (lying !== undefined) setLying(undefined);
  } else if (chosen === undefined) {
    if (lying?.leaves === false) setLying({ ...lying, leaves: true });
  } else if (
    asked?.id === chosen &&
    (lying?.leaves !== false || lying.id !== chosen || lying.tapped !== asked.tapped)
  ) {
    const place = below ? low(frame) : Pages.aside(frame, asked.tapped);
    const same = lying?.leaves === false && lying.id === chosen;

    setLying({
      ...asked,
      place,
      round: (lying?.round ?? 0) + (same ? 0 : 1),
      replaces: lying?.leaves === false && lying.place.left > 0 === place.left > 0,
      leaves: false,
    });
  }

  // Closed with its sheet open, a phone shows it above the page.
  useEffect(() => {
    if (!focused || pages !== "One" || stunde === undefined) return;

    router.setParams({ stunde: undefined });
    router.push(TimetableRoutes.lesson(stunde));
  }, [focused, pages, stunde, router]);

  return {
    perches,
    open: (lesson: LessonFlight.Lesson) => {
      // A second tap on the lesson takes its sheet away.
      if (lesson.id === chosen) {
        clear();

        return;
      }

      open(lesson, () => {
        if (pages === "One") {
          router.push(TimetableRoutes.lesson(lesson.id));

          return;
        }

        row.remember();
        ask(lesson.id);
        router.setParams({ stunde: lesson.id });
      });
    },
    chosen,
    /** How far the page moves up now, `undefined` where the sheet never lies below. */
    lift: below ? lift : undefined,
    /** What the sheet covers from the page's right and from its lower edge. */
    covered:
      lying?.leaves === false
        ? {
            right: below || lying.place.left === 0 ? 0 : insets.right + lying.place.width,
            bottom: below ? sheet : 0,
          }
        : undefined,
    /** For `LessonBeside`, which draws the sheet. */
    beside: {
      page,
      onLayout,
      lying,
      // Side by side the page's own title stays in sight. Below, the half that was tapped does.
      tallest: below ? tall - height / 2 + Tokens.layout.sheetHead.over : tall - Tokens.space.xxxl,
      onHeight: setSheet,
      close: row.back,
      onPulled: clear,
      onGone: () => setLying(undefined),
    },
  };
}

export type LessonBesideState = ReturnType<typeof useLessonBeside>["beside"];

/** Leads from a lesson's own sheet to the page below with it, once two pages fit. */
export function useBesidePage(id: string) {
  const navigation = useNavigation();
  const pages = usePages();
  const focused = useIsFocused();
  const below = useNavigationState(({ routes, index }) => routes[index - 1]?.key);
  const leads = focused && pages !== "One" && below !== undefined;

  useEffect(() => {
    if (!leads) return;

    navigation.dispatch({ ...CommonActions.setParams({ stunde: id }), source: below });
    navigation.goBack();
  }, [leads, below, id, navigation]);

  /** It is on its way there, and shows nothing here. */
  return leads;
}

/** The lower half of a tall page, no wider than what is read in it. */
const low = ({ width }: Frame.Frame): Pages.Across => {
  const wide = Math.min(width, Tokens.layout.contentMaxWidth);

  return { left: (width - wide) / 2, width: wide };
};

/** Two frames on, when the page has its new layout. */
const soon = (then: () => void) => {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(then);
  });

  return () => cancelAnimationFrame(frame);
};
