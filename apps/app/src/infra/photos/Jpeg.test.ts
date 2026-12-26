import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { Jpeg } from "./Jpeg.ts";
import { JpegTesting } from "./JpegTesting.ts";

const text = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");

const stripped = (jpeg: Uint8Array) => Result.getOrThrow(Jpeg.strip(jpeg));

describe("Jpeg.strip", () => {
  const photo = JpegTesting.photo(12, 16);

  const said = [
    "Exif",
    "xmpmeta",
    "MPF",
    ...Object.values(JpegTesting.secrets),
    // The position as Exif stores it, wherever it might stand.
    text(Uint8Array.from(JpegTesting.position.flatMap(JpegTesting.fraction))),
  ];

  it("takes the position, the camera and every comment out of a photo, and keeps the rest", () => {
    expect(said.filter((each) => !text(photo).includes(each))).toEqual([]);

    const left = stripped(photo);

    expect(said.filter((each) => text(left).includes(each))).toEqual([]);
    // Byte for byte: its shape, its colour profile and the picture.
    expect([...left]).toEqual([...JpegTesting.bare(12, 16)]);
    expect(text(left)).toContain("ICC_PROFILE");
    expect([...stripped(left)]).toEqual([...left]);
  });

  it("walks the scans of a progressive photo and fill bytes before a marker", () => {
    const scan = [0xff, 0xda, 0, 3, 1, 7, 0xff, 0x00, 0xff, 0xd3, 9];
    const table = [0xff, 0xc4, 0, 4, 5, 6];
    const comment = [0xff, 0xfe, 0, 4, 65, 66];
    const start = [0xff, 0xd8];
    const end = [0xff, 0xd9];

    const left = stripped(
      Uint8Array.from([...start, ...comment, ...scan, 0xff, ...comment, ...table, ...scan, ...end]),
    );

    expect([...left]).toEqual([...start, ...scan, ...table, ...scan, ...end]);
  });

  it("drops a segment no standard names, which could say anything", () => {
    const unknown = [0xff, 0xf7, 0, 4, 65, 66];
    const [first = 0, second = 0, ...others] = JpegTesting.bare(1, 1);

    expect([...stripped(Uint8Array.from([first, second, ...unknown, ...others]))]).toEqual([
      ...JpegTesting.bare(1, 1),
    ]);
  });

  it("keeps the pixels' density, but not the small picture a JFIF header may hold", () => {
    const [first = 0, second = 0, ...others] = JpegTesting.bare(1, 1);
    const density = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1];
    const small = [0xff, 0xe0, 0, 22, ...density, 1, 2, 9, 8, 7, 6, 5, 4];

    expect([...stripped(Uint8Array.from([first, second, ...small, ...others.slice(18)]))]).toEqual([
      ...JpegTesting.bare(1, 1),
    ]);
  });

  it("fails on every photo that was cut off, and on what isn't a JPEG", () => {
    const whole = JpegTesting.bare(2, 2);

    const cut = Array.from({ length: whole.length }, (_, length) =>
      Result.isFailure(Jpeg.strip(whole.subarray(0, length))),
    );

    expect(cut.every(Boolean)).toBe(true);
    expect(Result.isFailure(Jpeg.strip(new TextEncoder().encode("\u0089PNG\r\n")))).toBe(true);
  });
});
