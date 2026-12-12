import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// Effect's Crypto signs nothing, and WebCrypto reads no X.509 certificate.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import { Release } from "./Release.ts";

export * as Signing from "./Signing.ts";

/**
 * Turns `expo export --platform ios --platform android`'s output into a signed release (ADR 0041).
 * Only main's `sign-updates` step runs it, with the key no server holds.
 */

const PlatformFiles = Schema.Struct({
  bundle: Schema.String,
  assets: Schema.Array(Schema.Struct({ path: Schema.String, ext: Schema.String })),
});

/** The part of the export's `metadata.json` that lists each platform's files. */
const ExportMetadata = Schema.Struct({
  fileMetadata: Schema.Struct({ ios: PlatformFiles, android: PlatformFiles }),
});

const decodeMetadata = Schema.decodeEffect(Schema.fromJsonString(ExportMetadata));
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(Release.Manifest));
const encodeRollback = Schema.encodeEffect(Schema.fromJsonString(Release.RollBackToEmbedded));

/** The asset types a native export holds, by extension. */
const contentTypes = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["ttf", "font/ttf"],
  ["otf", "font/otf"],
  // Android's vector drawables.
  ["xml", "application/xml"],
  ["json", "application/json"],
]);

export class KeyRefused extends Schema.TaggedError<KeyRefused, { readonly brand: unique symbol }>()(
  "Signing.KeyRefused",
  { reason: Schema.String },
) {}

/** The key that signs, and the public key of the certificate the app pins, which must accept it. */
export interface Keys {
  readonly signing: NodeCrypto.KeyObject;
  readonly pinned: NodeCrypto.KeyObject;
}

/** The keys from the signing key's PEM, which only `sign-updates` reads, and the app's certificate. */
export const keys = (privateKey: string, certificate: string) =>
  Effect.try({
    try: () => ({
      signing: NodeCrypto.createPrivateKey(privateKey),
      pinned: new NodeCrypto.X509Certificate(certificate).publicKey,
    }),
    catch: () => KeyRefused.make({ reason: "the signing key or the certificate doesn't parse" }),
  });

/**
 * The `expo-signature` value for `body`: RSA PKCS#1 v1.5 over SHA-256, the app's `alg`. It fails
 * unless the pinned certificate accepts it, so a key the apps don't trust never publishes.
 */
export const sign = Effect.fn("Signing.sign")(function* (keys: Keys, body: Uint8Array) {
  // Node would sign with EC or RSA-PSS keys too, which neither client accepts.
  if (keys.signing.asymmetricKeyType !== "rsa" || keys.pinned.asymmetricKeyType !== "rsa") {
    return yield* KeyRefused.make({ reason: "the signing key and the certificate must be RSA" });
  }

  const padding = NodeCrypto.constants.RSA_PKCS1_PADDING;
  const signature = NodeCrypto.sign("sha256", body, { key: keys.signing, padding });

  if (!NodeCrypto.verify("sha256", body, { key: keys.pinned, padding }, signature)) {
    return yield* KeyRefused.make({
      reason: "the signing key doesn't match apps/app/updates/certificate.pem, which the app pins",
    });
  }

  return `sig="${Base64.encode(signature)}", keyid="${Release.keyId}"`;
});

/**
 * The densest Brotli, which Effect's response compression can't afford per request: about 20
 * seconds per bundle, once in CI, for about 70% fewer bytes than the plain file on every download.
 */
const brotli = (bytes: Uint8Array) =>
  Effect.callback<Uint8Array>((resume) => {
    const { constants } = NodeZlib;

    NodeZlib.brotliCompress(
      bytes,
      {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
          [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      },
      (error, packed) => resume(error === null ? Effect.succeed(packed) : Effect.die(error)),
    );
  });

export interface Input {
  /** The directory `expo export` wrote. */
  readonly exportDir: string;
  /** An empty directory for the release. */
  readonly out: string;
  /** Each platform's runtime version, as CI's `runtime-ios` and `runtime-android` computed it. */
  readonly runtimes: Readonly<Record<Release.Platform, string>>;
  /** The app's public Expo config, which `Constants.expoConfig` returns while the update runs. */
  readonly expoConfig: unknown;
  /** Newer than every earlier release's, so phones take it even after a revert. */
  readonly createdAt: DateTime.Utc;
  readonly ids: Readonly<Record<Release.Platform, string>>;
  readonly keys: Keys;
}

/** Writes both platforms' updates, signed, into `input.out`. */
export const write = Effect.fn("Signing.write")(function* (input: Input) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;

  const metadata = yield* decodeMetadata(
    yield* fs.readFileString(path.join(input.exportDir, "metadata.json")),
  );

  yield* fs.makeDirectory(path.join(input.out, "assets"), { recursive: true });

  /**
   * Copies a file of the export into `assets/`, with a Brotli copy where that is smaller, and
   * describes it as the protocol does.
   */
  const asset = Effect.fnUntraced(function* (
    file: string,
    key: (sha256: Uint8Array) => string,
    type: { readonly contentType: string; readonly fileExtension?: string },
  ) {
    const bytes = yield* fs.readFile(path.join(input.exportDir, file));
    const sha256 = yield* crypto.digest("SHA-256", bytes);
    const name = key(sha256);
    yield* fs.writeFile(path.join(input.out, "assets", name), bytes);

    const packed = yield* brotli(bytes);

    if (packed.length < bytes.length) {
      yield* fs.writeFile(path.join(input.out, "assets", Release.compressed(name)), packed);
    }

    return Release.Asset.make({
      hash: Base64Url.encode(sha256),
      key: name,
      url: `assets/${name}`,
      ...type,
    });
  });

  const signed = Effect.fnUntraced(function* (
    platform: Release.Platform,
    document: "manifest" | "rollback",
    json: string,
  ) {
    const body = new TextEncoder().encode(json);
    const files = Release.files(platform, document);
    yield* fs.writeFile(path.join(input.out, files.body), body);
    yield* fs.writeFileString(path.join(input.out, files.signature), yield* sign(input.keys, body));
  });

  for (const platform of Release.Platform.literals) {
    const files = metadata.fileMetadata[platform];

    yield* fs.makeDirectory(path.join(input.out, platform), { recursive: true });

    // Metro names an asset by its MD5, which the binary's embedded manifest keys it by too, so a
    // phone reuses the copy it was installed with. The bundle is keyed by its SHA-256.
    const launchAsset = yield* asset(files.bundle, Hex.encode, {
      contentType: "application/javascript",
    });

    const assets = yield* Effect.forEach(
      files.assets,
      (file) =>
        asset(file.path, () => path.basename(file.path), {
          contentType: contentTypes.get(file.ext) ?? "application/octet-stream",
          fileExtension: `.${file.ext}`,
        }),
      { concurrency: 4 },
    );

    yield* signed(
      platform,
      "manifest",
      yield* encodeManifest({
        id: input.ids[platform],
        createdAt: DateTime.formatIso(input.createdAt),
        runtimeVersion: input.runtimes[platform],
        launchAsset,
        assets,
        metadata: {},
        extra: { expoClient: input.expoConfig },
      }),
    );

    // Phones drop every update older than this, which is this release's update and all before it.
    yield* signed(
      platform,
      "rollback",
      yield* encodeRollback({
        type: "rollBackToEmbedded",
        parameters: {
          commitTime: DateTime.formatIso(DateTime.add(input.createdAt, { milliseconds: 1 })),
        },
      }),
    );
  }
});
