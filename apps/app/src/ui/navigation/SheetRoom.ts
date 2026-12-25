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
