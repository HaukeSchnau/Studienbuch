/**
 * Moves blobs between the device and the server while a connection lasts, one at a time beside its
 * rounds: first the uploads the outbox waits for, then every blob a row names that the device lacks.
 * No download starts while a round runs, so photos never hold back the rows a screen needs.
 */
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { SealedBlob, type CryptoSuite } from "@stu/e2ee";
import type { Connection } from "../protocol/Connection.ts";
import { BlobCache } from "./BlobCache.ts";
import { Ports } from "./Ports.ts";
import { Supervisor } from "./Supervisor.ts";

export * as Transfers from "./Transfers.ts";

/** `opened` downloads only the blobs a screen asked for, for a device that keeps them in memory. */
export type Downloads = "all" | "opened";

export interface Device {
  readonly downloads: Downloads;
  /** Waits until no round is running. */
  readonly quiet: Effect.Effect<void>;
  /** The server took a blob, so the command that waited for it can go. */
  readonly uploaded: (hash: string) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;
  readonly quotaFull: (hash: string) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;
  /** A blob is in the cache now, or known to be missing. */
  readonly arrived: Effect.Effect<void>;
}

interface Upload {
  readonly hash: string;
  readonly ct: Uint8Array;
  readonly from: Connection.Upload;
}

type Next = Data.TaggedEnum<{
  Upload: Upload;
  Download: { readonly hash: string };
  Nothing: {};
}>;

const Next = Data.taggedEnum<Next>();

const isTransferFailed = Schema.is(Ports.TransferFailed);

export const make = Effect.fnUntraced(function* (device: Device) {
  /** Something may have to move: a round ended, a command brought a blob, a screen opened one. */
  const wakeups = yield* Queue.sliding<void>(1);
  const asked = new Set<string>();
  /** Blobs the server had none of on this connection. A restore of the server drops them all. */
  const missing = new Set<string>();
  /** How often each blob went up, so a server that keeps losing one doesn't get it in a loop. */
  const sent = new Map<string, number>();

  const next = Effect.gen(function* () {
    const upload = yield* BlobCache.nextUpload;

    if (Option.isSome(upload)) return Next.Upload(upload.value);

    const hash = (yield* BlobCache.wanted).find(
      (each) => !missing.has(each) && (device.downloads === "all" || asked.has(each)),
    );

    return hash === undefined ? Next.Nothing() : Next.Download({ hash });
  });

  const download = Effect.fnUntraced(function* (remote: Ports.BlobRemote, hash: string) {
    yield* device.quiet;
    const ct = yield* remote.download(hash);

    // Bytes that aren't the blob would never open, so they count as none.
    if (Option.isSome(ct) && (yield* SealedBlob.hashOf(ct.value)) === hash) {
      yield* BlobCache.keep({ hash, ct: ct.value }, "downloaded");
    } else {
      yield* Effect.logWarning("The server has no blob a row names");
      missing.add(hash);
    }

    asked.delete(hash);
    yield* device.arrived;
  });

  const upload = Effect.fnUntraced(function* (
    remote: Ports.BlobRemote,
    { hash, ct, from }: Upload,
  ) {
    const before = sent.get(hash) ?? 0;

    if (before > 0) yield* Effect.flatMap(Supervisor.backoff(before), Effect.sleep);

    // Only one the server took counts, because `run` waits after a failure itself.
    yield* remote.upload(hash, ct, from).pipe(
      Effect.andThen(Effect.sync(() => sent.set(hash, before + 1))),
      Effect.andThen(device.uploaded(hash)),
      Effect.catchTags({
        "Transport.TransferFailed": (error) => {
          if (error.reason === "quota-full") return device.quotaFull(hash);

          // The command goes without its blob, and the server refuses it for its space.
          return error.reason === "not-member" ? device.uploaded(hash) : Effect.fail(error);
        },
      }),
    );
  });

  const wake = Effect.asVoid(Queue.offer(wakeups, undefined));

  /** Runs over one connection's `remote` until its scope closes. */
  const run = Effect.fnUntraced(function* (
    remote: Ports.BlobRemote,
  ): Effect.fn.Return<never, never, SqlClient.SqlClient | CryptoSuite.Service> {
    let failures = 0;
    missing.clear();
    yield* Queue.clear(wakeups);
    yield* Queue.take(wakeups);

    for (;;) {
      const exit = yield* Effect.exit(
        Effect.flatMap(
          next,
          Next.$match({
            Upload: (blob) => Effect.as(upload(remote, blob), true),
            Download: ({ hash }) => Effect.as(download(remote, hash), true),
            Nothing: () => Effect.succeed(false),
          }),
        ),
      );

      if (exit._tag === "Failure") {
        failures += 1;

        // A server or a network that doesn't answer is a normal state. Anything else is a bug.
        if (!Option.exists(Cause.findErrorOption(exit.cause), isTransferFailed)) {
          yield* Effect.logWarning("A transfer failed on the device");
        }

        yield* Effect.flatMap(Supervisor.backoff(failures), Effect.sleep);
        continue;
      }

      failures = 0;

      if (!exit.value) yield* Queue.take(wakeups);
    }
  });

  return {
    wake,
    run,
    /** Asks for one blob now, as a screen that shows it does. */
    ask: (hash: string) =>
      Effect.andThen(
        Effect.sync(() => asked.add(hash)),
        wake,
      ),
    isMissing: (hash: string) => missing.has(hash),
  } as const;
});
