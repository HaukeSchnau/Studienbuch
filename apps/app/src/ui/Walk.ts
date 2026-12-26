import { RegistryContext, useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect } from "expo-router";
import { use, useEffect, useState } from "react";

// How far the backpack has come on the way in. Each step draws a scene of its own, across routes and
// gates, so the way lives here for as long as the app runs, and the backpack walks on from there.

export * as Walk from "./Walk.ts";

/** Where the backpack stands at each step, as a share of the wave's width. The end is all of it. */
export const steps = {
  code: 0.117,
  account: 0.275,
  card: 0.438,
  name: 0.6,
  choices: 0.753,
  end: 1,
  signIn: 0.84,
  locked: 0.86,
} as const;

export type Step = keyof typeof steps;

const reached = Atom.make(Option.none<number>()).pipe(Atom.keepAlive);

/** Whether the last scene had the backpack in its picture, as in the locker, and not on the wave. */
const inside = Atom.make(false).pipe(Atom.keepAlive);

/** A first stretch starts this far before its step, outside the screen where that is further. */
const stretch = 0.27;

/**
 * The stretch that ends at `step`: where the last scene left the backpack, and where it goes. Without a
 * step it stays where it is, as while the app reads what comes next. A scene off the way, `walks`
 * false and without a step, shows none of it and leaves it as it was. Where the last scene had the
 * backpack in its picture, the next step has it leap onto the wave, and a scene that waits has none.
 */
export function useStretch(step: Step | undefined, walks = true) {
  const registry = use(RegistryContext);
  const [left] = useState(() => registry.get(reached));
  const [wasInside] = useState(() => registry.get(inside));

  const backpack =
    !walks || (wasInside && step === undefined)
      ? ("none" as const)
      : wasInside
        ? ("leaps" as const)
        : ("walks" as const);

  const to = step === undefined ? Option.getOrElse(left, () => steps.code) : steps[step];
  const from = Option.getOrElse(left, () => to - stretch);

  const off = step === undefined && !walks;

  useEffect(() => {
    if (off) return;

    registry.set(reached, Option.some(to));

    if (step !== undefined) registry.set(inside, !walks);
  }, [registry, to, off, step, walks]);

  return { backpack, ...(off ? { from: 0, to: 0 } : { from, to }) };
}

const got = Atom.make(Option.none<{ readonly art: string; readonly step: Step }>()).pipe(
  Atom.keepAlive,
);

/**
 * What the student gets now, as its sticker, for the backpack of the scene of `step`, or nothing after
 * all. Given before the step comes, so its scene knows from its first frame.
 */
export const useGetting = () => {
  const put = useAtomSet(got);

  return {
    gets: (art: string, step: Step) => put(Option.some({ art, step })),
    getsNothing: () => put(Option.none()),
  };
};

/** How long the backpack takes from the last scene's picture onto the wave, in ms. */
export const leaps = 760;

/** How long something takes to drop into the backpack, in ms. */
export const packs = 640;

/** What drops into the backpack in the scene of `step` now, once. Nothing does with reduced motion. */
export function useGot(step: Step | undefined) {
  const [getting, put] = useAtom(got);
  const still = useReducedMotion();
  const drops = Option.exists(getting, (each) => each.step === step);

  useEffect(() => {
    if (!drops) return;

    const timer = setTimeout(() => put(Option.none()), still ? 0 : packs);

    return () => clearTimeout(timer);
  }, [drops, put, still]);

  return drops && !still ? Option.map(getting, (each) => each.art) : Option.none<string>();
}

/** How long what comes out of the backpack waits for what drops into it as its scene begins, in ms. */
export function useTurn() {
  const registry = use(RegistryContext);
  const [wait] = useState(() => (Option.isSome(registry.get(got)) ? packs : 0));

  return wait;
}

// How many times the tabs are mounted: "Öffnen" puts new ones above those that are open already.
const open = Atom.make(0).pipe(Atom.keepAlive);

/**
 * Whether a scene of the way in has shown and the app hasn't opened since. A scene above the open app,
 * as "Noch verschlossen" after "Entsperren", belongs to the app: the gate below keeps the tabs.
 */
export const useUnderway = () => {
  const shown = useShown();

  return useAtomValue(open) === 0 && shown;
};

/** Whether a scene has shown since the student was last in the app, also one above the open tabs. */
export const useShown = () => Option.isSome(useAtomValue(reached));

/**
 * The way ends as the app opens, and again each time the student comes back to it, so a later way in
 * starts at its beginning.
 */
export function useArrived() {
  const registry = use(RegistryContext);

  useEffect(() => {
    registry.update(open, (count) => count + 1);

    return () => registry.update(open, (count) => count - 1);
  }, [registry]);

  useFocusEffect(useStableCallback(useArrive()));
}

/** Ends the way where a student leaves it for the app before its last step. */
export function useArrive() {
  const registry = use(RegistryContext);

  return () => {
    registry.set(reached, Option.none());
    registry.set(inside, false);
    // What no scene showed any more would drop into the backpack of a later one.
    registry.set(got, Option.none());
  };
}
