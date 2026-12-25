/// <reference lib="dom" />

/** keyboard.ts on the web, as the browser decides whether to draw its focus ring. */
export const atKeyboard = (): boolean => document.activeElement?.matches(":focus-visible") === true;
