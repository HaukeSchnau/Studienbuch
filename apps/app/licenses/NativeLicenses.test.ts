import { assert, it } from "@effect/vitest";

import { NativeLicenses } from "./NativeLicenses.ts";

// The native builds need a Mac and the Android SDK, which CI's checks don't have, so this asks
// autolinking which packages the builds would link. One nobody reviewed may compile in a library
// whose licence the app must show.
it("knows what every natively linked package compiles in", async () => {
  const linked = (await NativeLicenses.nativeModules()).map((each) => each.name);

  assert.deepStrictEqual(NativeLicenses.unreviewed(linked), []);
});
