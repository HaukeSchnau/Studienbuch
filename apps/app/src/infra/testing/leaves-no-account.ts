import { afterAll, beforeAll, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { VirtualDevice } from "../device/VirtualDevice.ts";

// Runs around every browser test file (vite.config.ts). A worker opens its files one after another in
// one browser profile, so an account that a file leaves on the tab's own device is signed in there for
// the next file, whose tests then fail now and then. The file that left it fails here instead.
// Devices with names of their own are free to leave what they like, as no other file opens them.

const sessions = Effect.promise(() => indexedDB.databases()).pipe(
  // Most files never touch the keychain, and loading the app's own reader for them takes time.
  Effect.map((all) => all.some(({ name }) => name === "studienbuch-keychain")),
  Effect.flatMap((touched) =>
    touched
      ? Effect.flatMap(
          Effect.promise(() => import("./own-sessions.ts")),
          (each) => each.ownSessions,
        )
      : Effect.succeed([]),
  ),
);

const databases = Effect.promise(async () => {
  // A test may block the storage as a private window does, and then nothing can be left in it.
  const device = await navigator.storage
    .getDirectory()
    .then((root) => root.getDirectoryHandle("studienbuch"))
    .then((studienbuch) => studienbuch.getDirectoryHandle(VirtualDevice.current))
    .catch(() => undefined);

  const names: Array<string> = [];

  if (device !== undefined) for await (const [name] of device.entries()) names.push(name);

  return names.filter((name) => name.startsWith("account-"));
});

const accounts = Effect.map(Effect.all([sessions, databases], { concurrency: 1 }), (all) =>
  all.flat(),
);

const before = new Set<string>();

beforeAll(async () => {
  for (const each of await Effect.runPromise(accounts)) before.add(each);
});

afterAll(async () => {
  const left = (await Effect.runPromise(accounts)).filter((each) => !before.has(each));

  expect(left, "This file leaves an account signed in for the next one").toEqual([]);
});
