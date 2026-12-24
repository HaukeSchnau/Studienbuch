/** Standard input for a console command's `--email -`. */
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

export * as AccountLookupTesting from "./AccountLookupTesting.ts";

/** Standard input holding `address` as its one line, as `echo <address> |` gives it. */
export const onStdin = (address: string) =>
  Stdio.layerTest({ stdin: Stream.make(new TextEncoder().encode(`${address}\n`)) });
