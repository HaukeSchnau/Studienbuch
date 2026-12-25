import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Photos } from "./Photos.ts";

// The browser's file dialog and a canvas. No permission is asked and nothing is written to the disk.

/**
 * The file the student chooses. Without `capture`, a phone's browser offers camera and library. The
 * input is on the page while the dialog is open: Safari forgets one that isn't, and its answer.
 */
const chosen = Effect.acquireUseRelease(
  Effect.sync(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.hidden = true;
    document.body.append(input);

    return input;
  }),
  (input) =>
    Effect.callback<Option.Option<File>>((resume) => {
      input.addEventListener("change", () =>
        resume(Effect.succeed(Option.fromNullishOr(input.files?.[0]))),
      );
      input.addEventListener("cancel", () => resume(Effect.succeedNone));
      input.click();
    }),
  (input) => Effect.sync(() => input.remove()),
);

/** Draws the picture upright, as its Exif says it was held, and small enough. */
const encode = async (file: Blob): Promise<Photos.Taken | undefined> => {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const { width, height } = Photos.fitted(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  if (context === null) return undefined;
  // A JPEG has no transparency, and what a PNG leaves open would turn black.
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", Photos.quality),
  );

  // Safari frees a canvas late, and a few large ones reach its limit.
  canvas.width = 0;
  canvas.height = 0;

  return blob === null
    ? undefined
    : { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
};

export const read = (file: Blob) =>
  Effect.tryPromise({ try: () => encode(file), catch: () => Photos.Unreadable.make() }).pipe(
    Effect.filterOrFail(
      (taken) => taken !== undefined,
      () => Photos.Unreadable.make(),
    ),
  );

/** Whether the camera app may keep its own copy of a photo taken for the app, as Android's do. */
export const keepsOwnCopy = navigator.userAgent.includes("Android");

export const layer = Layer.succeed(Photos.Service)({
  sources: ["file"],
  pick: () => Effect.map(chosen, Option.map(read)),
});
