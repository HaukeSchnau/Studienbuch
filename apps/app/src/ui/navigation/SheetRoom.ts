import { createContext, useContext } from "react";

export * as SheetRoom from "./SheetRoom.ts";

const Room = createContext<number | undefined>(undefined);

/** Gives the height of the screens above our own tab bar to the sheets that open there. */
export const Provider = Room.Provider;

/**
 * The height from the window's top to where a sheet stands, `undefined` where that is the window's
 * bottom: iOS lays its sheets over the tab bar, Android's stand on it.
 */
export const useHeight = () => useContext(Room);

const Taken = createContext(0);

/** Gives the top inset a `Banner` took to the sheets, which lie over it and still have to clear that. */
export const TakenTop = Taken.Provider;

/** The top inset that a `Banner` above took, 0 without one. */
export const useTakenTop = () => useContext(Taken);
