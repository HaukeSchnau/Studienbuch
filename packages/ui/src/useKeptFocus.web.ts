/// <reference lib="dom" />
import { useLayoutEffect, useRef, type ComponentRef } from "react";
import type { FlatList, View } from "react-native";

import type { KeptFocus, KeptRows } from "./useKeptFocus.ts";

// The control that had the keyboard focus last, and until when it takes the focus back. One at a
// time, as the page has one focus.
let kept:
  | { readonly key: string; readonly until: number; readonly control: HTMLElement }
  | undefined;

// Longer than a list lets a used item linger before moving it (HomeworkPanel: 1.2 s).
const keepFor = 3000;

// How long a list may take to scroll to a moved row, which on a slow phone measures the rows on the
// way first. The row takes the focus back only from the page itself, so waiting long is harmless.
const followFor = 10_000;

// Rows a list renders below the screen's last at its default window, about.
const nearby = 20;

// The control that takes the focus back after a move, if one does.
export const keeping = () => (kept !== undefined && Date.now() < kept.until ? kept : undefined);

// A press anywhere moves the focus on purpose, even onto the page itself, so nothing takes it back.
const drop = () => {
  kept = undefined;
};

/** `keepFocusFor` of useKeptFocus.ts on the web. A press of the mouse keeps nothing. */
export const keepFocusFor = (key: string): void => {
  const control = document.activeElement;

  if (!(control instanceof HTMLElement) || !control.matches(":focus-visible")) return;

  kept = { key, until: Date.now() + keepFor, control };
  document.addEventListener("pointerdown", drop, { capture: true, once: true });
};

/**
 * useKeptFocus.ts on the web. A list moves an item by moving or re-creating its element, which
 * drops the focus to the page, or by moving the elements around it, which can leave it out of view.
 * The control that had the keyboard focus last takes it back after the move, and its item scrolls
 * into view, so Tab and a screen reader go on from where the student is. A mouse needs neither.
 */
export function useKeptFocus(key: string | undefined): KeptFocus {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const item = useRef<ComponentRef<typeof View>>(null);

  useLayoutEffect(() => {
    const element: unknown = ref.current;

    const mine = key !== undefined && keeping()?.key === key;

    if (!mine || !(element instanceof HTMLElement)) return;

    if (document.activeElement === null || document.activeElement === document.body) {
      element.focus({ preventScroll: true });
    }

    const { left, right, top, bottom } = element.getBoundingClientRect();
    const outside = left < 0 || right > window.innerWidth || top < 0 || bottom > window.innerHeight;

    if (document.activeElement === element && outside) {
      const shown: unknown = item.current;

      // The whole item, centred, so the first and last come back with the list's own padding.
      (shown instanceof HTMLElement ? shown : element).scrollIntoView({
        block: "nearest",
        inline: "center",
      });
    }
  });

  const keep = () => {
    const element: unknown = ref.current;

    if (!(element instanceof HTMLElement)) return;

    kept =
      key !== undefined && element.matches(":focus-visible")
        ? { key, until: Date.now() + keepFor, control: element }
        : undefined;

    if (kept !== undefined) {
      document.addEventListener("pointerdown", drop, { capture: true, once: true });
    }
  };

  return { control: { ref, onFocus: keep, onUsed: keep }, item };
}

/**
 * useKeptFocus.ts on the web. A row the list moves out of the rows it renders, as a homework ticked
 * at the top of "Offen" moves to "Erledigt" two hundred rows down, would leave the focus on the
 * page. So the list scrolls to the row's new place, where the row renders and takes the focus back.
 */
export function useKeptRows<A>(
  rows: ReadonlyArray<A>,
  holds: (row: A, key: string) => boolean,
): KeptRows<A> {
  const ref = useRef<FlatList<A>>(null);
  // Where the row with the kept focus was at the last render, once this list holds its control.
  const at = useRef<{ readonly key: string; readonly index: number } | undefined>(undefined);

  const scrollTo = (index: number) =>
    ref.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });

  useLayoutEffect(() => {
    const focus = keeping();
    const index = focus === undefined ? -1 : rows.findIndex((row) => holds(row, focus.key));
    const node: unknown = ref.current?.getScrollableNode();

    // Only the list the control is in follows it, not one off screen that shows the same item.
    const holding =
      node instanceof HTMLElement && focus !== undefined && node.contains(focus.control);

    const before = at.current?.key === focus?.key ? at.current : undefined;

    at.current =
      focus !== undefined && index >= 0 && (holding || before !== undefined)
        ? { key: focus.key, index }
        : undefined;

    if (focus === undefined || before === undefined || index < 0 || index === before.index) return;

    // Still rendered, so useKeptFocus brings it into view if it has to.
    if (focus.control.isConnected) return;

    kept = { ...focus, until: Date.now() + followFor };
    scrollTo(index);
  });

  // The rows there aren't measured yet. A first jump by their average height lands near the row;
  // then each step brings the last measured row to the top, so the list renders the next ones.
  const onScrollToIndexFailed = ({
    index,
    highestMeasuredFrameIndex,
    averageItemLength,
  }: Parameters<KeptRows<A>["onScrollToIndexFailed"]>[0]) => {
    const list = ref.current;

    if (list === null) return;

    if (index - highestMeasuredFrameIndex > nearby) {
      list.scrollToOffset({ offset: index * averageItemLength, animated: false });
    } else {
      list.scrollToIndex({ index: highestMeasuredFrameIndex, viewPosition: 0, animated: false });
    }

    // The row's place as of the last render, and only while its control keeps the focus.
    requestAnimationFrame(() => {
      const target = at.current;

      if (target !== undefined && keeping()?.key === target.key) scrollTo(target.index);
    });
  };

  return { ref, onScrollToIndexFailed };
}
