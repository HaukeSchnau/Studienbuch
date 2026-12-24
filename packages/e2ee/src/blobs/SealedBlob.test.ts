import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { TestCrypto } from "../testing/TestCrypto.ts";
import { SealedBlob } from "./SealedBlob.ts";

const photo = (length: number) => Uint8Array.from({ length }, (_, index) => (index * 31) & 0xff);

describe("SealedBlob", () => {
  it.effect("opens what it sealed, whatever the content ends with, in steps of 64 KiB", () =>
    Effect.gen(function* () {
      for (const [content, steps] of [
        [new Uint8Array(0), 1],
        [new Uint8Array(100), 1],
        [Uint8Array.of(1, 0x80, 0, 0), 1],
        [photo(SealedBlob.step - 1), 1],
        [photo(SealedBlob.step), 2],
        [photo(SealedBlob.maxPadded - 1), 64],
      ] as const) {
        const { hash, key, ct } = yield* SealedBlob.seal(content);

        assert.strictEqual(ct.length, SealedBlob.overhead + steps * SealedBlob.step);
        assert.isTrue(SealedBlob.isSealedLength(ct.length));
        assert.strictEqual(yield* SealedBlob.hashOf(ct), hash);
        assert.deepStrictEqual(yield* SealedBlob.open(key, ct), content);
      }
    }).pipe(Effect.provide(TestCrypto.layer("blob"))),
  );

  it.effect("refuses a file that doesn't fit 4 MiB with its marker", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(SealedBlob.seal(photo(SealedBlob.maxPadded)));

      assert.deepStrictEqual(refused, SealedBlob.TooLarge.make({ bytes: SealedBlob.maxPadded }));
    }).pipe(Effect.provide(TestCrypto.layer("large"))),
  );

  it.effect("gives one photo two keys and two names, so two uploads can't be matched", () =>
    Effect.gen(function* () {
      const [first, second] = [
        yield* SealedBlob.seal(photo(10)),
        yield* SealedBlob.seal(photo(10)),
      ];

      assert.notStrictEqual(first.key, second.key);
      assert.notStrictEqual(first.hash, second.hash);
    }).pipe(Effect.provide(TestCrypto.layer("twice"))),
  );

  it.effect(
    "refuses another key, a changed byte, a cut ciphertext and a key of another length",
    () =>
      Effect.gen(function* () {
        const { key, ct } = yield* SealedBlob.seal(photo(10));
        const other = yield* SealedBlob.seal(photo(10));
        const changed = Uint8Array.from(ct);
        changed[100] = (changed[100] ?? 0) ^ 1;

        const tags = yield* Effect.forEach(
          [
            [other.key, ct],
            [key, changed],
            [key, ct.subarray(0, ct.length - 1)],
            [key.slice(4), ct],
          ] as const,
          ([withKey, bytes]) =>
            Effect.map(Effect.flip(SealedBlob.open(withKey, bytes)), ({ _tag }) => _tag),
          { concurrency: 1 },
        );

        assert.deepStrictEqual(tags, [
          "E2ee.WrongSecret",
          "E2ee.WrongSecret",
          "E2ee.Malformed",
          "E2ee.Malformed",
        ]);
      }).pipe(Effect.provide(TestCrypto.layer("refused"))),
  );

  it("takes only the lengths it makes", () => {
    const { overhead, step, maxSealed, isSealedLength } = SealedBlob;

    assert.deepStrictEqual(
      [
        0,
        overhead,
        overhead + 1,
        overhead + step,
        overhead + step + 1,
        maxSealed,
        maxSealed + step,
      ].map(isSealedLength),
      [false, false, false, true, false, true, false],
    );
  });
});
