import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Release } from "./Release.ts";
import { Updates } from "./Updates.ts";
import { UpdatesTesting } from "./UpdatesTesting.ts";

const revision = "0123abc";

/** The routes serving a freshly signed release, its directory beside them. */
class Served extends Context.Service<Served, { readonly dir: string }>()(
  "@stu/server/updates/Updates.test/Served",
) {}

const server = Layer.unwrap(
  Effect.map(Served, ({ dir }) =>
    HttpRouter.serve(Updates.layer(Option.some(dir)), {
      disableLogger: true,
      disableListenLog: true,
    }),
  ),
).pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(Layer.effect(Served)(UpdatesTesting.signedRelease)),
  Layer.provide(Layer.succeed(Deployment.Current)({ revision, environment: "development" })),
  Layer.provideMerge(Layer.effect(Database.Drizzle)(PgDrizzle.makeWithDefaults())),
  Layer.provide(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
);

/** A phone's launch: what expo-updates sends, and the one part a multipart answer holds. */
const launch = Effect.fnUntraced(function* (headers: Record<string, string>) {
  const response = yield* (yield* HttpClient.HttpClient).get("/api/updates/manifest", { headers });
  const body = response.status === 200 ? yield* response.text : "";

  const [, partHeaders = "", partBody = ""] =
    /^--studienbuch-update\r\n([\s\S]*?)\r\n\r\n([\s\S]*)\r\n--studienbuch-update--\r\n$/u.exec(
      body,
    ) ?? [];

  return {
    status: response.status,
    protocol: response.headers["expo-protocol-version"],
    name: /name="([a-z]+)"/u.exec(partHeaders)?.[1],
    signature: /^expo-signature: (.*)$/mu.exec(partHeaders)?.[1],
    body: partBody,
  };
});

const iosPhone = {
  "expo-platform": "ios",
  "expo-runtime-version": UpdatesTesting.runtimes.ios,
  "expo-protocol-version": "1",
  "eas-client-id": "6d0f4c3e-0000-4000-8000-000000000000",
};

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("acceptsBrotli", () => {
  it.each([
    ["gzip, deflate, br", true],
    ["zstd, br, gzip", true],
    ["BR;q=0.5", true],
    ["*", true],
    ["gzip", false],
    ["br;q=0", false],
    ["*, br;q=0", false],
    [undefined, false],
  ])("%s takes Brotli: %s", (header, takes) => {
    expect(Updates.acceptsBrotli(header)).toBe(takes);
  });
});

describe.skipIf(Postgres18.socket === null)("Updates", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "sends the signed manifest to a binary with the same runtime, and nothing to others",
      () =>
        Effect.gen(function* () {
          const release = yield* Release.load((yield* Served).dir);

          expect(yield* launch(iosPhone)).toEqual({
            status: 200,
            protocol: "1",
            name: "manifest",
            signature: release.updates.ios.manifest.signature,
            body: text(release.updates.ios.manifest.body),
          });

          const none = {
            status: 204,
            protocol: "1",
            name: undefined,
            signature: undefined,
            body: "",
          };

          expect([
            yield* launch({ ...iosPhone, "expo-runtime-version": "an older binary" }),
            yield* launch({ ...iosPhone, "expo-platform": "web" }),
            yield* launch({ "expo-protocol-version": "1" }),
          ]).toEqual([none, none, none]);
        }),
    );

    it.effect("serves the files the manifests name, and no other", () =>
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;

        const get = (key: string) =>
          Effect.flatMap(client.get(`/api/updates/assets/${key}`), (response) =>
            Effect.map(response.status === 200 ? response.text : Effect.succeed(""), (body) => ({
              status: response.status,
              type: response.headers["content-type"],
              body,
            })),
          );

        expect(yield* get("d1ea1496f9057eb392d5bbf3732a61b7")).toEqual({
          status: 200,
          type: "font/ttf",
          body: "a font",
        });
        expect((yield* get("..%2Fios%2Fmanifest.json")).status).toBe(404);
        expect((yield* get("ffffffffffffffffffffffffffffffff")).status).toBe(404);
      }),
    );

    it.effect("sends a bundle as Brotli to a phone that takes it, and plain to others", () =>
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        const release = yield* Release.load((yield* Served).dir);

        const bundle = [...release.assets].find(([, { contentType }]) =>
          contentType.startsWith("application/javascript"),
        )?.[0];

        const get = (key: string, acceptEncoding: string | undefined) =>
          Effect.flatMap(
            client.get(`/api/updates/assets/${key}`, {
              headers: acceptEncoding === undefined ? {} : { "accept-encoding": acceptEncoding },
            }),
            (response) =>
              Effect.map(response.arrayBuffer, (body) => ({
                encoding: response.headers["content-encoding"],
                vary: response.headers["vary"],
                length: Number(response.headers["content-length"]),
                body: text(new Uint8Array(body)),
              })),
          );

        const ios = yield* get(bundle ?? "", "gzip, deflate, br");
        const android = yield* get(bundle ?? "", "zstd, br, gzip");
        const plain = yield* get(bundle ?? "", "gzip");
        const font = yield* get("d1ea1496f9057eb392d5bbf3732a61b7", "br");

        // The client undoes the Brotli, as a phone's HTTP stack does.
        expect([ios.encoding, android.encoding, plain.encoding, font.encoding]).toEqual([
          "br",
          "br",
          undefined,
          undefined,
        ]);
        expect(new Set([ios.body, android.body, plain.body]).size).toBe(1);
        expect(ios.length).toBeLessThan(plain.length);
        expect([ios.vary, plain.vary]).toEqual(["accept-encoding", "accept-encoding"]);
        expect(font.body).toBe("a font");
      }),
    );

    it.effect("answers the rolled-back release's directive until it resumes", () =>
      Effect.gen(function* () {
        const release = yield* Release.load((yield* Served).dir);

        yield* Updates.rollBack(revision);
        const rolledBack = yield* launch(iosPhone);
        yield* Updates.rollBack("another release");
        yield* Updates.resume(revision);
        const resumed = yield* launch(iosPhone);

        expect([rolledBack.name, rolledBack.signature, rolledBack.body]).toEqual([
          "directive",
          release.updates.ios.rollback.signature,
          text(release.updates.ios.rollback.body),
        ]);
        expect(resumed.name).toBe("manifest");
      }),
    );
  });
});
