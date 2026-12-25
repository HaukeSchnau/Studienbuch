import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect } from "expo-router";
import { use, useEffect, useState } from "react";

// How far the backpack has come on the way in. Each step draws a scene of its own, across routes and
// gates, so the way lives here for as long as the app runs, and the backpack walks on from there.

export * as Walk from "./Walk.ts";

/** Where the backpack stands at each step, as a share of the wave's width. */
export const steps = {
  code: 0.117,
  account: 0.275,
  card: 0.438,
  name: 0.6,
  choices: 0.753,
  end: 0.865,
  signIn: 0.84,
  locked: 0.86,
} as const;

export type Step = keyof typeof steps;

const reached = Atom.make(Option.none<number>()).pipe(Atom.keepAlive);

/** A first stretch starts this far before its step, outside the screen where that is further. */
const stretch = 0.27;

/**
 * The stretch that ends at `step`: where the last scene left the backpack, and where it goes. Without a
 * step it stays where it is, as while the app reads what comes next.
 */
export function useStretch(step: Step | undefined) {
  const registry = use(RegistryContext);
  const [left] = useState(() => registry.get(reached));
  const to = step === undefined ? Option.getOrElse(left, () => steps.code) : steps[step];
  const from = Option.getOrElse(left, () => to - stretch);

  useEffect(() => registry.set(reached, Option.some(to)), [registry, to]);

  return { from, to };
}

/** Whether a scene of the way in has shown and the app hasn't opened since. */
export const useUnderway = () => Option.isSome(useAtomValue(reached));

/**
 * The way ends as the app opens, and again each time the student comes back to it, as from signing in
 * once more over the open tabs: a later wait belongs to the app.
 */
export function useArrived() {
  const registry = use(RegistryContext);

  useFocusEffect(useStableCallback(() => registry.set(reached, Option.none())));
}
