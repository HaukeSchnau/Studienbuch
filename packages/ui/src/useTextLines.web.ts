/// <reference lib="dom" />
import { use, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import type { View } from "react-native";

import { ScreenWidth } from "./ScreenWidth.ts";
import { useStableCallback } from "./useStableCallback.ts";
import type { Line, TextLines } from "./useTextLines.ts";

/**
 * Where a box on the screen lies inside `element`, before the elements around it turned or scaled both,
 * as a tilted sheet of paper does. The browser answers only with the upright boxes around what it drew.
 */
function uprightIn(element: HTMLElement) {
  let turn = new DOMMatrix();

  for (let each: Element | null = element; each !== null; each = each.parentElement) {
    turn = new DOMMatrix(getComputedStyle(each).transform).multiply(turn);
  }

  // Only how it turned and scaled: where it moved to shows in the boxes.
  const { a, b, c, d } = turn;
  const area = a * d - b * c;
  const reach = Math.abs(a * d) - Math.abs(b * c);

  const measure = (box: DOMRect) => ({
    x: box.left + box.width / 2,
    y: box.top + box.height / 2,
    width: (Math.abs(d) * box.width - Math.abs(c) * box.height) / reach,
    height: (Math.abs(a) * box.height - Math.abs(b) * box.width) / reach,
  });

  const outer = measure(element.getBoundingClientRect());

  return (box: DOMRect): Line => {
    const { x, y, width, height } = measure(box);
    const right = x - outer.x;
    const down = y - outer.y;

    return {
      x: (d * right - c * down) / area + (outer.width - width) / 2,
      y: (a * down - b * right) / area + (outer.height - height) / 2,
      width,
      height,
    };
  };
}

/**
 * useTextLines.ts on the web, where text reports no lines: the DOM gives the boxes of the lines of
 * the text inside the view, measured again whenever the view's size or the words change.
 */
export function useTextLines(words?: ReactNode): TextLines {
  const [lines, setLines] = useState<ReadonlyArray<Line> | undefined>(undefined);
  const node = useRef<unknown>(null);
  const pictured = use(ScreenWidth.Pictured) !== undefined;

  const measure = useStableCallback(() => {
    const element = node.current;

    if (!(element instanceof HTMLElement)) return;

    // The text node alone: the elements around it have boxes of their own.
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();

    if (text === null) return;

    // A page zooms and turns its picture of a phone, and boxes are the page's. The one line there
    // is as wide as its view.
    if (pictured) {
      setLines([{ x: 0, y: 0, width: element.offsetWidth, height: element.offsetHeight }]);

      return;
    }

    const range = document.createRange();

    range.selectNodeContents(text);

    const boxes = Array.from(range.getClientRects(), uprightIn(element));

    setLines(
      boxes.filter(
        // The space a line breaks at has a box of its own behind the words.
        ({ y }, index) => boxes.findIndex((each) => Math.abs(each.y - y) < 1) === index,
      ),
    );
  });

  // Other words may fill a box of the same size, which reports no layout then. The first ones do.
  const measured = useRef(words);

  useLayoutEffect(() => {
    if (measured.current === words) return;

    measured.current = words;
    measure();
  }, [words, measure]);

  return {
    lines,
    container: {
      ref: (view: ComponentRef<typeof View> | null) => {
        node.current = view;
      },
      onLayout: measure,
    },
    text: {},
  };
}
