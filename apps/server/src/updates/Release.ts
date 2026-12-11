import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export * as Release from "./Release.ts";

// A release's over-the-air updates as `sign-updates` writes them and `serve --updates` reads them
// (ADR 0041): every file of either update in `assets/<key>`, beside it its Brotli copy where that
// is smaller (`compressed`), and per platform the manifest and the rollBackToEmbedded directive as
// the exact bytes their signatures cover (`files`).

export const Platform = Schema.Literals(["ios", "android"]);

export type Platform = typeof Platform.Type;

/** A file of an update as the Expo Updates protocol names it. `hash` is what the client checks. */
export const Asset = Schema.Struct({
  /** The file's SHA-256 in unpadded base64url. */
  hash: Schema.String,
  /** The file's name in `assets/` and on the device, which must be a safe file name. */
  key: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32,64}$/u)),
  contentType: Schema.String,
  fileExtension: Schema.optional(Schema.String),
  /** Relative, so the client resolves it against the update URL its binary names. */
  url: Schema.String,
});

export type Asset = typeof Asset.Type;

/**
 * A platform's update. `metadata` stays empty: the server's `expo-manifest-filters` header, which
 * nothing signs, can then never mark the running update as unfit and let an older one replace it.
 */
export const Manifest = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  runtimeVersion: Schema.String,
  launchAsset: Asset,
  assets: Schema.Array(Asset),
  metadata: Schema.Struct({}),
  extra: Schema.Struct({ expoClient: Schema.Unknown }),
});

export type Manifest = typeof Manifest.Type;

export const RollBackToEmbedded = Schema.Struct({
  type: Schema.Literal("rollBackToEmbedded"),
  parameters: Schema.Struct({ commitTime: Schema.String }),
});

/** The key id in every `expo-signature`, which the app's `codeSigningMetadata` names too. */
export const keyId = "main";

/** Where a document of `platform` and its signature live in a release. */
export const files = (platform: Platform, document: "manifest" | "rollback") => ({
  body: `${platform}/${document}.json`,
  signature: `${platform}/${document}.signature`,
});

/** Where `assets/<key>`'s Brotli copy lives. The manifest's hash stays over the plain bytes. */
export const compressed = (key: string) => `${key}.br`;

/** A signed document as the server answers it: its bytes and its `expo-signature` value. */
export interface Signed {
  readonly body: Uint8Array;
  readonly signature: string;
}

export interface Update {
  readonly runtimeVersion: string;
  readonly manifest: Signed;
  readonly rollback: Signed;
}

/** A file the server may send, and whether a Brotli copy sits beside it. */
export interface Served {
  readonly contentType: string;
  readonly brotli: boolean;
}

export interface Loaded {
  readonly updates: Readonly<Record<Platform, Update>>;
  /** Every key either manifest names. */
  readonly assets: ReadonlyMap<string, Served>;
  readonly assetPath: (key: string) => string;
}

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(Manifest));

/** Reads a release that `sign-updates` wrote, and fails when a file is missing or malformed. */
export const load = Effect.fn("Release.load")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const signed = Effect.fnUntraced(function* (
    platform: Platform,
    document: "manifest" | "rollback",
  ) {
    const { body, signature } = files(platform, document);

    return {
      body: yield* fs.readFile(path.join(dir, body)),
      signature: (yield* fs.readFileString(path.join(dir, signature))).trim(),
    };
  });

  const update = Effect.fnUntraced(function* (platform: Platform) {
    const manifest = yield* signed(platform, "manifest");
    const parsed = yield* decodeManifest(new TextDecoder().decode(manifest.body));

    return {
      parsed,
      update: {
        runtimeVersion: parsed.runtimeVersion,
        manifest,
        rollback: yield* signed(platform, "rollback"),
      },
    };
  });

  const ios = yield* update("ios");
  const android = yield* update("android");

  const assetPath = (key: string) => path.join(dir, "assets", key);

  const named = new Map(
    [ios.parsed, android.parsed].flatMap((manifest) =>
      [manifest.launchAsset, ...manifest.assets].map((asset) => [asset.key, asset.contentType]),
    ),
  );

  // Releases signed before the Brotli copies have none, and are served plain.
  const assets = new Map(
    yield* Effect.forEach(
      named,
      ([key, contentType]) =>
        Effect.map(
          fs.exists(assetPath(compressed(key))),
          (brotli) => [key, { contentType, brotli } satisfies Served] as const,
        ),
      { concurrency: 1 },
    ),
  );

  return {
    updates: { ios: ios.update, android: android.update },
    assets,
    assetPath,
  } satisfies Loaded;
});
