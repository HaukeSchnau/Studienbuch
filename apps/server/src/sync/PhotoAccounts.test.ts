import { describe, expect, it } from "@effect/vitest";
import { Photos } from "@stu/api/Photos";
import { Blobs, Ports } from "@stu/sync/server";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Stream from "effect/Stream";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { Busy } from "../routes/Busy.ts";
import { PhotoAccounts } from "./PhotoAccounts.ts";

type Env = Readonly<Record<string, string>>;

const config = (env: Env) => ConfigProvider.layer(ConfigProvider.fromEnv({ env }));

/** What a server with `env` lets each account store. */
const quota = (env: Env) =>
  Layer.build(PhotoAccounts.layer).pipe(
    Effect.map(Context.get(Ports.BlobQuota)),
    Effect.provide(config(env)),
  );

/** Whoever sends the account's id as its bearer token. */
const sessions = Layer.succeed(
  Ports.SessionResolver,
  Ports.SessionResolver.of({
    resolve: (headers) =>
      Effect.succeed(
        Option.map(Headers.get(headers, "authorization"), (value) => ({
          accountId: value.replace(/^Bearer /u, ""),
          sessionId: "session",
          expiresAt: DateTime.makeUnsafe("2100-01-01T00:00:00Z"),
        })),
      ),
    revoked: Stream.never,
  }),
);

/** What a server with `env` answers `account`, or someone without a session. */
const mine = (env: Env, account?: string) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(Photos.Rpcs);

    return yield* client["Photos.mine"](
      undefined,
      account === undefined ? {} : { headers: { authorization: `Bearer ${account}` } },
    );
  }).pipe(
    Effect.map(({ open }) => open),
    Effect.catchTags({ "Photos.SignedOut": ({ _tag }) => Effect.succeed(_tag) }),
    Effect.provide(
      PhotoAccounts.handlers.pipe(
        Layer.provide([sessions, S3Bucket.layer, PhotoAccounts.layer]),
        Layer.merge(Busy.layer),
        Layer.provide(config(env)),
      ),
    ),
  );

const bucket = {
  S3_ENDPOINT: "http://127.0.0.1:1",
  S3_REGION: "garage",
  S3_BUCKET: "photos",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

describe("PHOTO_ACCOUNTS", () => {
  it.effect.each<{ readonly list: string | undefined; readonly may: ReadonlyArray<string> }>([
    { list: undefined, may: [] },
    { list: "", may: [] },
    { list: "*", may: ["lena", "tom", "mia", ""] },
    { list: "lena,tom", may: ["lena", "tom"] },
  ])("$list lets $may store photos", ({ list, may }) =>
    Effect.gen(function* () {
      const { bytesOf } = yield* quota(list === undefined ? {} : { PHOTO_ACCOUNTS: list });
      const accounts = ["lena", "tom", "mia", ""];

      expect(accounts.map(bytesOf)).toEqual(
        accounts.map((account) => (may.includes(account) ? Blobs.quotaBytes : 0)),
      );
    }),
  );

  it.effect.each(["lena, tom", "lena,,tom", "lena,", "*,lena", "lena;tom", "lena\ntom"])(
    "%j stops the server without naming an account",
    (list) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(quota({ PHOTO_ACCOUNTS: list }));

        expect(Exit.isFailure(exit)).toBe(true);
        const said = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "";
        expect(said).toContain("PHOTO_ACCOUNTS");
        expect(said).not.toMatch(/lena|tom/u);
        // The rest of what a logger could print of it.
        expect(Formatter.format(exit)).not.toMatch(/lena|tom/u);
      }),
  );
});

describe("Photos.mine", () => {
  it.effect("is open to a listed account on a server with a bucket", () =>
    Effect.gen(function* () {
      const listed = { ...bucket, PHOTO_ACCOUNTS: "lena" };

      expect([
        yield* mine(listed, "lena"),
        yield* mine(listed, "tom"),
        yield* mine({ PHOTO_ACCOUNTS: "lena" }, "lena"),
        yield* mine(listed),
      ]).toEqual([true, false, false, "Photos.SignedOut"]);
    }),
  );
});
