import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useIsFocused } from "expo-router";
import { createContext, useContext, useEffect } from "react";

export * as SheetRoom from "./SheetRoom.ts";

const Room = createContext<number | undefined>(undefined);

/** Gives the height of the screens above our own tab bar to the sheets that open there. */
export const Provider = Room.Provider;

/**
 * The height of the screens a sheet opens over, `undefined` where that is the whole window: iOS lays
 * its sheets over the tab bar and a `Banner`, Android's stand on the one and below the other.
 */
export const useHeight = () => useContext(Room);

interface Taken {
  /**
   * The top inset. Sheets still keep off it: iOS's lie over the banner, and Android keeps this much
   * free below it.
   */
  readonly inset: number;
  /** The banner's whole height, which lies above Android's sheets. */
  readonly height: number;
}

const ByBanner = createContext<Taken>({ inset: 0, height: 0 });

/** Tells the sheets what a `Banner` took from the top of the window. */
export const TakenByBanner = ByBanner.Provider;

/** What the banners above took, nothing without one. */
export const useTakenByBanner = () => useContext(ByBanner);

const open = Atom.make(0);

/** Counts a sheet as open while it is in front. Android's tabs stay in reach below it. */
export function useStandsInFront() {
  const count = useAtomSet(open);
  const focused = useIsFocused();

  useEffect(() => {
    if (!focused) return;

    count((sheets) => sheets + 1);

    return () => count((sheets) => sheets - 1);
  }, [count, focused]);
}

/** Whether a sheet that may hold a field is in front. */
export const useSheetInFront = () => useAtomValue(open) > 0;
