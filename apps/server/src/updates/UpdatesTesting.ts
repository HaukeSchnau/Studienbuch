import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { Signing } from "./Signing.ts";

export * as UpdatesTesting from "./UpdatesTesting.ts";

/** An export as `expo export --platform ios --platform android` lays it out, with one shared asset. */
export const exportFiles = {
  "_expo/static/js/ios/index-1a2b.hbc": "ios bytecode",
  "_expo/static/js/android/index-3c4d.hbc": "android bytecode",
  "assets/0a328cd9c1afd0afe8e3b1ec5165b1b4": "a png",
  "assets/d1ea1496f9057eb392d5bbf3732a61b7": "a font",
  "metadata.json": JSON.stringify({
    version: 0,
    bundler: "metro",
    fileMetadata: {
      ios: {
        bundle: "_expo/static/js/ios/index-1a2b.hbc",
        assets: [{ path: "assets/0a328cd9c1afd0afe8e3b1ec5165b1b4", ext: "png" }],
      },
      android: {
        bundle: "_expo/static/js/android/index-3c4d.hbc",
        assets: [
          { path: "assets/0a328cd9c1afd0afe8e3b1ec5165b1b4", ext: "png" },
          { path: "assets/d1ea1496f9057eb392d5bbf3732a61b7", ext: "ttf" },
        ],
      },
    },
  }),
};

export const runtimes = { ios: "ios-runtime-1", android: "android-runtime-1" };

export const createdAt = DateTime.makeUnsafe("2026-12-11T17:00:00.000Z");

/** A key pair like the real one: RSA-2048, its private half as the PKCS#8 PEM `sign-updates` reads. */
export const keyPair = Effect.gen(function* () {
  const pair = yield* Effect.promise(() =>
    crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    ),
  );

  const der = yield* Effect.promise(() => crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const lines = Base64.encode(new Uint8Array(der)).match(/.{1,64}/gu) ?? [];

  return {
    publicKey: pair.publicKey,
    pem: ["-----BEGIN PRIVATE KEY-----", ...lines, "-----END PRIVATE KEY-----", ""].join("\n"),
  };
});

/** Whether `signature`, an `expo-signature` value, signs `body` with `publicKey`. */
export const verifies = (publicKey: CryptoKey, signature: string, body: Uint8Array) => {
  const bytes = Base64.decode(/sig="([^"]+)"/u.exec(signature)?.[1] ?? "");

  return Result.isFailure(bytes)
    ? Effect.succeed(false)
    : Effect.promise(() =>
        crypto.subtle.verify(
          "RSASSA-PKCS1-v1_5",
          publicKey,
          new Uint8Array(bytes.success),
          new Uint8Array(body),
        ),
      );
};

/** A release that `Signing.write` made from `exportFiles`, in a scoped temporary directory. */
export const signedRelease = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  const exportDir = path.join(root, "export");

  for (const [file, content] of Object.entries(exportFiles)) {
    yield* fs.makeDirectory(path.dirname(path.join(exportDir, file)), { recursive: true });
    yield* fs.writeFileString(path.join(exportDir, file), content);
  }

  const { publicKey, pem } = yield* keyPair;
  const out = path.join(root, "release");

  yield* Signing.write({
    exportDir,
    out,
    runtimes,
    expoConfig: { name: "Studienbuch", slug: "studienbuch" },
    createdAt,
    ids: {
      ios: "8f1e2d3c-4b5a-4968-8776-655443322110",
      android: "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d",
    },
    key: yield* Signing.privateKey(pem),
  });

  return { dir: out, exportDir, publicKey };
});
