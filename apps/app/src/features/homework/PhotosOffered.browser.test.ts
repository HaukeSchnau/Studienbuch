import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";

import { Photos } from "../../infra/photos/Photos.ts";
import { PhotosOffered } from "./PhotosOffered.ts";

// The state behind it runs on the engine, whose database needs a browser.

const device = (sources: ReadonlyArray<Photos.Source>) =>
  Layer.merge(
    KeyValueStore.layerMemory,
    Layer.succeed(Photos.Service)({ sources, pick: () => Effect.succeedNone }),
  );

/** What a screen hears, from the start on, while the device reaches the server for each answer. */
const run = (...said: ReadonlyArray<Option.Option<boolean>>) =>
  Effect.suspend(() => {
    const rest = [...said];

    return PhotosOffered.answers(
      Stream.fromIterable(said.flatMap(() => [false, true])),
      Effect.sync(() => rest.shift() ?? Option.none()),
    ).pipe(Stream.runCollect);
  });

const open = Option.some(true);
const closed = Option.some(false);
const none = Option.none<boolean>();

it.effect("only an account the server lets add photos is offered to, also offline", () =>
  Effect.gen(function* () {
    // Nobody has told the device yet.
    assert.deepStrictEqual(yield* run(none), [false]);
    assert.deepStrictEqual(yield* run(open), [false, true]);
    // The next start, offline, and one that gets no answer.
    assert.deepStrictEqual(yield* run(), [true]);
    assert.deepStrictEqual(yield* run(none, none), [true]);
    // The account lost it.
    assert.deepStrictEqual(yield* run(closed), [true, false]);
    assert.deepStrictEqual(yield* run(), [false]);
  }).pipe(Effect.provide(device(["file"]))),
);

it.effect("a phone that can't take photos yet is never offered to", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* run(open), [false]);
  }).pipe(Effect.provide(device([]))),
);
