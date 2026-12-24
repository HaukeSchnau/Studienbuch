/// <reference lib="dom" />

// Room between the window's edge and what a scroll brings into view.
const margin = 24;

interface Place {
  readonly scroller: HTMLElement;
  readonly top: number;
}

/**
 * The scroll view around `element` and how far down its content the element lies, by layout
 * offsets: a rectangle would count the entrance the element is still in (Arrive.web.tsx).
 */
const placeIn = (element: HTMLElement, top = 0): Place | undefined => {
  const parent = element.offsetParent;
  const below = top + element.offsetTop;

  if (!(parent instanceof HTMLElement)) return;

  return /auto|scroll/u.test(getComputedStyle(parent).overflowY)
    ? { scroller: parent, top: below }
    : placeIn(parent, below);
};

/**
 * Focuses `element` and scrolls to it if it lies outside its scroll view, once the page took its new
 * layout: a sign-in card only gets its next step's height between layout and paint
 * (useHeight.web.ts), too late for the browser's own scroll.
 */
export function focusInView(element: HTMLElement) {
  element.focus({ preventScroll: true });

  // It answers after the ResizeObservers of the same frame.
  new IntersectionObserver((_, observer) => {
    observer.disconnect();

    const place = placeIn(element);

    if (place === undefined) return;

    const { scroller, top } = place;
    const above = top < scroller.scrollTop;
    const below = top + element.offsetHeight > scroller.scrollTop + scroller.clientHeight;

    if (above || below) scroller.scrollTop = top - margin;
  }).observe(element);
}
