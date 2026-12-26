import { assert, it } from "@effect/vitest";
import { CryptoSuite, SealedBlob } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import { JpegTesting } from "./JpegTesting.ts";
import { Photos } from "./Photos.ts";
import { layer, read } from "./platform.web.ts";

const said = ["Exif", "xmpmeta", ...Object.values(JpegTesting.secrets)];

/** What a device that opens the sealed photo sees of it: its size and the colour of each corner. */
const seen = async (jpeg: Uint8Array<ArrayBuffer>) => {
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  context?.drawImage(bitmap, 0, 0);

  const at = (x: number, y: number) => [...(context?.getImageData(x, y, 1, 1).data ?? [])];

  return {
    size: [width, height],
    corners: {
      topLeft: at(20, 20),
      topRight: at(width - 20, 20),
      bottomLeft: at(20, height - 20),
      bottomRight: at(width - 20, height - 20),
    },
  };
};

it.effect("a photo leaves upright, small enough and without a word about where it was taken", () =>
  Effect.gen(function* () {
    // 2,400 by 3,200 pixels once upright, stored on its side.
    const photo = JpegTesting.photo(300, 400);
    const taken = yield* read(new Blob([photo], { type: "image/jpeg" }));
    const { ref, ct } = yield* Photos.seal(taken);
    const opened = new Uint8Array(yield* SealedBlob.open(ref.key, ct));
    const { size, corners } = yield* Effect.promise(() => seen(opened));
    const text = new TextDecoder("latin1").decode(opened);

    assert.deepStrictEqual(
      said.filter((each) => text.includes(each)),
      [],
    );
    assert.deepStrictEqual(size, [1536, 2048]);
    assert.deepStrictEqual([ref.width, ref.height], [1536, 2048]);

    for (const corner of ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const) {
      for (const [index, level] of JpegTesting.corners[corner].entries()) {
        assert.approximately(corners[corner][index] ?? 0, level, 12, corner);
      }
    }
  }).pipe(Effect.provide(CryptoSuite.layer)),
);

it.effect("a small picture keeps its size, and what is no picture is unreadable", () =>
  Effect.gen(function* () {
    const { width, height } = yield* read(new Blob([JpegTesting.photo(4, 6)]));
    const failed = yield* Effect.flip(read(new Blob(["Kein Bild"], { type: "image/heic" })));

    assert.deepStrictEqual([width, height, failed._tag], [32, 48, "Photos.Unreadable"]);
  }),
);

it.effect(
  "the browser's dialog answers with a photo or with nothing, and leaves the page as it was",
  () =>
    Effect.gen(function* () {
      const { pick } = yield* Photos.Service;
      const inputs = () => [...document.querySelectorAll<HTMLInputElement>("input[type=file]")];

      /** Opens the dialog and closes it as the student does. */
      const closed = Effect.fnUntraced(function* (close: (input: HTMLInputElement) => void) {
        const picking = yield* Effect.forkChild(pick("file"), { startImmediately: true });

        for (const input of inputs()) close(input);

        return yield* Fiber.join(picking);
      });

      const cancelled = yield* closed((input) => input.dispatchEvent(new Event("cancel")));

      const photo = yield* closed((input) => {
        const files = new DataTransfer();
        files.items.add(new File([JpegTesting.photo(4, 6)], "Tafel.jpg", { type: "image/jpeg" }));
        input.files = files.files;
        input.dispatchEvent(new Event("change"));
      });

      const taken = yield* Effect.flatten(Effect.fromOption(photo));

      assert.isTrue(Option.isNone(cancelled));
      assert.deepStrictEqual([taken.width, taken.height], [32, 48]);
      assert.deepStrictEqual(inputs(), []);
    }).pipe(Effect.provide(layer)),
);
