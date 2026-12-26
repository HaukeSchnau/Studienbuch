import {
  createContext,
  use,
  useCallback,
  useSyncExternalStore,
  type ComponentRef,
  type RefObject,
} from "react";
import type { View } from "react-native";

/** A sticker's place on a page, and how strongly it shows there, from 0 to 1. */
export interface Held {
  readonly view: ComponentRef<typeof View>;
  /** What it stands in, such as a lesson's cell. */
  readonly around?: RefObject<ComponentRef<typeof View> | null> | undefined;
  readonly quiet: number;
}

/** The places on a page that stickers fly from, for the screen that knows about their flights. */
export interface Perches {
  /** Where a sticker stands, `undefined` once that is gone. */
  readonly hold: (id: string, held: Held | undefined) => void;
  readonly isAway: (id: string) => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}

/** Without one, as on the landing page, every sticker stays in its place. */
export const PerchesContext = createContext<Perches | undefined>(undefined);

const never = () => () => undefined;

/** A `Perch`'s ref, by which it is found and measured, and whether its sticker is away. */
export function usePerch(id: string, quiet: number, around?: Held["around"]) {
  const perches = use(PerchesContext);
  const away = () => perches?.isAway(id) ?? false;

  return {
    ref: useCallback(
      (view: ComponentRef<typeof View> | null) =>
        perches?.hold(id, view === null ? undefined : { view, quiet, around }),
      [perches, id, quiet, around],
    ),
    away: useSyncExternalStore(perches?.subscribe ?? never, away, away),
  };
}
