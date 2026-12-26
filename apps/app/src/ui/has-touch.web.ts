/// <reference lib="dom" />

/** has-touch.ts on the web: a browser with a mouse alone has none. */
export const hasTouch = () => window.matchMedia("(any-pointer: coarse)").matches;
