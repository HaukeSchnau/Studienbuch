import { assert, it } from "@effect/vitest";

import generated from "../src/features/profile/Licenses.json";
import { NativeLicenses } from "./NativeLicenses.ts";

// The native builds need a Mac and the Android SDK, which CI's checks don't have, so this asks
// autolinking which packages the builds would link. One nobody reviewed may compile in a library
// whose licence the app must show.
it("knows what every natively linked package compiles in", async () => {
  const linked = (await NativeLicenses.nativeModules()).map((each) => each.name);

  assert.deepStrictEqual(NativeLicenses.unreviewed(linked), []);
});

// Writing the list needs an export and the network, so CI only checks that it was written since
// native.json last changed.
it("shows every library of native.json", () => {
  const shown = (library: (typeof NativeLicenses.list.libraries)[number]) =>
    generated.packages.some(
      (each) =>
        each.name === library.name &&
        each.version === library.version &&
        each.platforms.join() === library.platforms.join() &&
        each.texts.length === library.texts.length,
    );

  assert.deepStrictEqual(
    NativeLicenses.list.libraries.filter((library) => !shown(library)).map((each) => each.name),
    [],
  );
});
