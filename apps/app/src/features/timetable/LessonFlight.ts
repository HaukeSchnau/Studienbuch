import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { Flight } from "@stu/ui/Flight";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import type { Held, Perches } from "@stu/ui/usePerch";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Atom from "effect/reactivity/Atom";
import { useNavigation } from "expo-router";
import { type ComponentRef, useContext, useEffect, useId, useState } from "react";
import { Dimensions, type View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";

// A lesson's sticker flies from its place in the week or on the Übersicht into the lesson's sheet and
// back. The two are screens of their own, so what both know about the flight is here.

export * as LessonFlight from "./LessonFlight.ts";

/** What is known of a lesson before its sheet has read it. */
export interface Lesson {
  readonly id: string;
  readonly mark: SubjectMark.Mark;
  readonly off?: string | undefined;
}

interface Flying {
  readonly state: Flight.State;
  readonly lesson: Lesson | undefined;
  /** How strongly the sticker shows in its place. */
  readonly quiet: number;
  /** Where the sticker's place is by now, `undefined` once nobody would see it land there. */
  readonly place: () => Flight.Spot | undefined;
}

const nowhere: Flying = { state: Flight.home, lesson: undefined, quiet: 1, place: () => undefined };

const flying = Atom.make<Flying>(nowhere).pipe(Atom.keepAlive);

/** The flight, for the layer that draws the sticker on its way. */
export const useFlying = () => useAtomValue(flying);

/** Tells the flight what happens to a trip. */
export function useTell() {
  const registry = useContext(RegistryContext);

  return useStableCallback((trip: Flight.Trip | undefined, event: Flight.Event) => {
    if (trip === undefined) return;

    const now = registry.get(flying);

    registry.set(flying, { ...now, state: Flight.next(now.state, trip, event) });
  });
}

/**
 * The places a screen's lessons fly from, for `PerchesContext`, and how a tap opens one's sheet. A
 * lesson without a place on the screen, and any with reduced motion, opens without a flight.
 */
export function useLessonPlaces({
  onPlaced,
  down,
}: {
  /** A lesson got its place, as once the plan is read. */
  readonly onPlaced: (id: string) => void;
  /** How far the page is about to come down, and the places with it. */
  readonly down: () => number;
}) {
  const registry = useContext(RegistryContext);
  const navigation = useNavigation();
  const haptic = useHaptics();
  const still = useReducedMotion();
  // The same lesson may stand in both tabs.
  const screen = useId();
  const key = (id: string) => `${screen}/${id}`;
  const placed = useStableCallback(onPlaced);
  const settling = useStableCallback(down);
  const [views] = useState(() => new Map<string, Held>());

  const [perches] = useState((): Perches => ({
    hold: (id, held) => {
      if (held === undefined) views.delete(id);
      else views.set(id, held);

      if (held !== undefined) placed(id);
    },
    isAway: (id) => Flight.isAway(registry.get(flying).state, key(id)),
    subscribe: (onChange) => registry.subscribe(flying, onChange),
  }));

  return {
    perches,
    /** Where a lesson is in the window, `undefined` when it has gone. */
    placeOf: useStableCallback((id: string) => {
      const held = views.get(id);
      const at = (held?.around?.current ?? held?.view)?.getBoundingClientRect();

      // In a tab that isn't shown nothing has a size.
      return at === undefined || at.width === 0 ? undefined : at;
    }),
    /** `show` brings the sheet the sticker flies to. */
    open: useStableCallback((lesson: Lesson, show: () => void) => {
      // Two quick taps would open two sheets.
      if (!navigation.isFocused()) return;

      const view = () => views.get(lesson.id)?.view;
      const place = () => spotOf(view(), settling());
      const from = still ? undefined : spotOf(view(), 0);

      registry.set(
        flying,
        from === undefined
          ? nowhere
          : {
              state: Flight.start({ id: key(lesson.id), from }),
              lesson,
              quiet: views.get(lesson.id)?.quiet ?? 1,
              place,
            },
      );

      haptic("light");
      show();
    }),
  };
}

/** Where a view is in the window once it came `down`, `undefined` when it has gone or lies outside. */
const spotOf = (
  view: ComponentRef<typeof View> | undefined,
  down: number,
): Flight.Spot | undefined => {
  if (view === undefined) return undefined;

  const at = view.getBoundingClientRect();
  const { x, width, height } = at;
  const y = at.y + down;
  // oxlint-disable-next-line studienbuch/no-window-width -- the sticker flies over the whole window.
  const window = Dimensions.get("window");
  const seen = x + width > 0 && x < window.width && y + height > 0 && y < window.height;

  return seen && width > 0 ? { x, y, size: width } : undefined;
};

/** A lesson sheet's part in the flight: its trip, if a sticker flies into it, and what it tells. */
export function useLessonTrip(id: string) {
  const registry = useContext(RegistryContext);
  const tell = useTell();
  const haptic = useHaptics();
  const { state } = useAtomValue(flying);

  // Another sheet's flight may begin while this one still closes.
  const [{ trip, known }] = useState(() => {
    const now = registry.get(flying);

    return now.state.at === "waiting" && now.lesson?.id === id
      ? { trip: now.state.trip, known: now.lesson }
      : { trip: undefined, known: undefined };
  });

  const gone = useStableCallback(() => tell(trip, { is: "gone" }));

  useEffect(() => gone, [gone]);

  return {
    trip,
    state,
    /** What the tapped place knew of the lesson. */
    known,
    holds: Flight.isInSheet(state, trip),
    onOpening: () => tell(trip, { is: "opening" }),
    onLaidOut: (to: Flight.Spot) => tell(trip, { is: "laidOut", to }),
    onClosing: (from?: Flight.Spot, speed?: number) => {
      tell(trip, { is: "closing", from, to: registry.get(flying).place(), speed });
      haptic("light");
    },
  };
}
