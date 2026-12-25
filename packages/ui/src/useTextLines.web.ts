/// <reference lib="dom" />
import { useRef, useState, type ComponentRef } from "react";
import type { View } from "react-native";

import type { Line, TextLines } from "./useTextLines.ts";

/**
 * useTextLines.ts on the web, where text reports no lines: the DOM gives the boxes of the lines of
 * the text inside the view, measured again whenever the view's size changes.
 */
export function useTextLines(): TextLines {
  const [lines, setLines] = useState<ReadonlyArray<Line> | undefined>(undefined);
  const node = useRef<unknown>(null);

  return {
    lines,
    container: {
      ref: (view: ComponentRef<typeof View> | null) => {
        node.current = view;
      },
      onLayout: () => {
        const element = node.current;

        if (!(element instanceof HTMLElement)) return;

        // The text node alone: the elements around it have boxes of their own.
        const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();

        if (text === null) return;

        const range = document.createRange();

        range.selectNodeContents(text);

        const box = element.getBoundingClientRect();

        const boxes = Array.from(range.getClientRects());

        setLines(
          boxes
            // The space a line breaks at has a box of its own behind the words.
            .filter(({ top }, index) => boxes.findIndex((each) => each.top === top) === index)
            .map(({ left, top, width, height }) => ({
              x: left - box.left,
              y: top - box.top,
              width,
              height,
            })),
        );
      },
    },
    text: {},
  };
}
