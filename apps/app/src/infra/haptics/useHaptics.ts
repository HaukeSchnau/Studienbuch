import { useAtomSet } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";

import { Haptics } from "./Haptics.ts";
import { layer } from "./platform.ts";

const play = Atom.runtime(layer).fn((haptic: Haptics.Haptic) =>
  Effect.flatMap(Haptics.Service, (haptics) => haptics.play(haptic)),
);

/** Plays a haptic by its name: `const haptic = useHaptics()`, then `haptic("tick")`. */
export const useHaptics = () => useAtomSet(play);
