/// <reference lib="dom" />

/** Whether a finger can use the app in this browser, which then shows what to pull. */
export const hasTouch = () => window.matchMedia("(any-pointer: coarse)").matches;
