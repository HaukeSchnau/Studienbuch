import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { HandOver } from "./HandOver.ts";

// Safari reads an object URL after the click returns, so the URL stays a while.
const revoke = (url: string) =>
  Effect.sync(() => URL.revokeObjectURL(url)).pipe(Effect.delay("1 minute"), Effect.forkDetach);

/**
 * Hands a file to the browser, which saves it or, on iOS, opens it to share or print. It runs
 * without waiting, so it stays inside the press that asked for it. The browser doesn't say what became
 * of the file.
 */
export const download = Option.some<HandOver.HandOver>({
  tellsOutcome: false,
  give: Effect.fnUntraced(function* (file) {
    const url = URL.createObjectURL(new Blob([file.bytes.slice()], { type: file.type }));
    const link = document.createElement("a");

    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();

    yield* revoke(url);
  }),
});
