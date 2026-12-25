import { useRef, type ComponentRef, type RefObject } from "react";
import type { FlatList, View } from "react-native";

export interface KeptFocus {
  /** For the item's control, such as TickBox's `kept`. */
  readonly control: {
    readonly ref: RefObject<ComponentRef<typeof View> | null>;
    readonly onFocus: () => void;
    readonly onUsed: () => void;
  };
  /** For the item's view, which scrolls into view after a move. */
  readonly item: RefObject<ComponentRef<typeof View> | null>;
}

/** For a list of rows that renders only those near the screen: its `ref` and a prop it needs. */
export interface KeptRows<A> {
  readonly ref: RefObject<FlatList<A> | null>;
  readonly onScrollToIndexFailed: (info: {
    readonly index: number;
    readonly highestMeasuredFrameIndex: number;
    readonly averageItemLength: number;
  }) => void;
}

/**
 * For an item that its list may move, such as a homework card that moves once it is ticked.
 * useKeptFocus.web.ts gives the keyboard focus back after the move. On the phones the hook only
 * holds the refs: how VoiceOver and TalkBack follow a moved control is untested.
 */
export function useKeptFocus(_key: string | undefined): KeptFocus {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const item = useRef<ComponentRef<typeof View>>(null);

  return { control: { ref, onFocus: () => undefined, onUsed: () => undefined }, item };
}

/**
 * Before a control goes that brings the item of `key` back, such as "Rückgängig": the item's control
 * takes its keyboard focus (useKeptFocus.web.ts). The phones' screen readers find their own way.
 */
export const keepFocusFor = (_key: string): void => undefined;

/**
 * For a list that renders only the rows near the screen and may move a row with the kept focus
 * where it renders none. useKeptFocus.web.ts scrolls the list to the row's new place; on the phones
 * the hook only holds the ref.
 */
export function useKeptRows<A>(
  _rows: ReadonlyArray<A>,
  _holds: (row: A, key: string) => boolean,
): KeptRows<A> {
  const ref = useRef<FlatList<A>>(null);

  return { ref, onScrollToIndexFailed: () => undefined };
}
