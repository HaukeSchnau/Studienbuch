import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Release } from "./Release.ts";
import { Signing } from "./Signing.ts";
import { UpdatesTesting } from "./UpdatesTesting.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- an EC key, which Signing must refuse
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Release.Manifest));

const decodeRollback = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Release.RollBackToEmbedded),
);

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const isRefused = Schema.is(Signing.KeyRefused);

layer(NodeServices.layer)("Signing", (it) => {
  it.effect("signs each platform's manifest and rollback over the bytes the server sends", () =>
    Effect.gen(function* () {
      const { dir, publicKey } = yield* UpdatesTesting.signedRelease;
      const release = yield* Release.load(dir);

      const verified = Release.Platform.literals.map((platform) => {
        const update = release.updates[platform];

        return [
          UpdatesTesting.verifies(publicKey, update.manifest.signature, update.manifest.body),
          UpdatesTesting.verifies(publicKey, update.rollback.signature, update.rollback.body),
        ];
      });

      expect(verified).toEqual([
        [true, true],
        [true, true],
      ]);

      // A byte changed after signing no longer verifies.
      const body = Uint8Array.from(release.updates.ios.manifest.body);
      body.set([0x20], body.length - 1);
      expect(UpdatesTesting.verifies(publicKey, release.updates.ios.manifest.signature, body)).toBe(
        false,
      );
      expect(release.updates.ios.manifest.signature).toMatch(
        /^sig="[A-Za-z0-9+/=]+", keyid="main"$/u,
      );
    }).pipe(Effect.scoped),
  );

  it.effect("names every file by its content, so the client checks what it downloads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const crypto = yield* Crypto.Crypto;
      const { dir, exportDir } = yield* UpdatesTesting.signedRelease;
      const release = yield* Release.load(dir);
      const ios = yield* decodeManifest(text(release.updates.ios.manifest.body));
      const android = yield* decodeManifest(text(release.updates.android.manifest.body));

      const sha256 = (file: string) =>
        Effect.flatMap(fs.readFile(path.join(exportDir, file)), (bytes) =>
          Effect.map(crypto.digest("SHA-256", bytes), Base64Url.encode),
        );

      expect({
        runtimes: [release.updates.ios.runtimeVersion, release.updates.android.runtimeVersion],
        launchHash: android.launchAsset.hash,
        assets: android.assets.map(({ key, url, contentType, fileExtension }) => ({
          key,
          url,
          contentType,
          fileExtension,
        })),
        metadata: android.metadata,
        createdAt: android.createdAt,
        served: [...release.assets.keys()].length,
        brotli: [...release.assets].flatMap(([key, { brotli }]) => (brotli ? [key] : [])),
      }).toEqual({
        runtimes: ["ios-runtime-1", "android-runtime-1"],
        launchHash: yield* sha256("_expo/static/js/android/index-3c4d.hbc"),
        assets: [
          {
            key: "0a328cd9c1afd0afe8e3b1ec5165b1b4",
            url: "assets/0a328cd9c1afd0afe8e3b1ec5165b1b4",
            contentType: "image/png",
            fileExtension: ".png",
          },
          {
            key: "d1ea1496f9057eb392d5bbf3732a61b7",
            url: "assets/d1ea1496f9057eb392d5bbf3732a61b7",
            contentType: "font/ttf",
            fileExtension: ".ttf",
          },
        ],
        metadata: {},
        createdAt: "2026-12-11T17:00:00.000Z",
        // Two bundles, and the png both platforms share once.
        served: 4,
        // Only the bundles shrink, and the hash stays over their plain bytes.
        brotli: [ios.launchAsset.key, android.launchAsset.key],
      });

      const plain = yield* fs.readFile(release.assetPath(android.launchAsset.key));

      const packed = yield* fs.readFile(
        release.assetPath(Release.compressed(android.launchAsset.key)),
      );

      expect([text(plain), text(NodeZlib.brotliDecompressSync(packed))]).toEqual([
        "android bytecode ".repeat(64),
        "android bytecode ".repeat(64),
      ]);
      expect(packed.length).toBeLessThan(plain.length);
    }).pipe(Effect.scoped),
  );

  it.effect("rolls back exactly the updates up to its own release", () =>
    Effect.gen(function* () {
      const { dir } = yield* UpdatesTesting.signedRelease;
      const release = yield* Release.load(dir);

      expect(yield* decodeRollback(text(release.updates.ios.rollback.body))).toEqual({
        type: "rollBackToEmbedded",
        parameters: { commitTime: "2026-12-11T17:00:00.001Z" },
      });
    }).pipe(Effect.scoped),
  );

  it.effect("publishes nothing signed with a key the app doesn't pin or can't check", () =>
    Effect.gen(function* () {
      const ec = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });

      const exits = yield* Effect.forEach(
        [
          {
            signing: UpdatesTesting.keyPair().privateKey,
            pinned: UpdatesTesting.keyPair().publicKey,
          },
          { signing: ec.privateKey, pinned: ec.publicKey },
        ],
        (keys) => Effect.exit(UpdatesTesting.release(keys)),
        { concurrency: 1 },
      );

      expect(
        exits.map((exit) => Exit.isFailure(exit) && isRefused(Cause.squash(exit.cause))),
      ).toEqual([true, true]);
    }).pipe(Effect.scoped),
  );
});
