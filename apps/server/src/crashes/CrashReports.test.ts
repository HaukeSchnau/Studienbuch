import { describe, expect, layer } from "@effect/vitest";
import { Api } from "@stu/api";
import { Crash } from "@stu/api/Crash";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcServer from "effect/rpc/RpcServer";
import type * as Schema from "effect/Schema";
import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import { TelemetryTesting } from "../infra/telemetry/TelemetryTesting.ts";
import { Limits } from "../limits/Limits.ts";
import { CrashReports } from "./CrashReports.ts";

const server = HttpRouter.serve(
  RpcServer.layerHttp({ group: Crash.Rpcs, path: Api.path, protocol: "http" }).pipe(
    Layer.provide([CrashReports.handlers, Api.serialization]),
  ),
  { disableListenLog: true },
).pipe(Layer.provideMerge(HttpServerTesting.layer), Layer.provideMerge(TelemetryTesting.layer));

const report = {
  kind: "render",
  tag: "Sync.PushFailed",
  frames: [{ file: "bundle", line: 1, col: 48213 }],
  route: "/(tabs)/(noten)/noten/[courseId]",
  release: { version: "2.0.0", build: "12" },
  platform: "ios 18",
  count: 3,
  hour: "2026-12-24T09",
};

/** What a modified app can put in place of a payload. */
type Forged = Readonly<Record<string, Schema.Json>>;

/** Posts `payload` past the client's types and answers the body. */
const post = Effect.fnUntraced(function* (payload: Forged, address: string) {
  // As the client writes a request, whose own `_tag` no constructor of ours makes.
  const line = `{"_tag":"Request","id":"1","tag":"Crash.report","headers":[],"payload":${Formatter.formatJson(payload)}}`;

  const response = yield* HttpClient.execute(
    HttpClientRequest.post(Api.path, { headers: { "x-forwarded-for": address } }).pipe(
      HttpClientRequest.bodyText(`${line}\n`, "application/ndjson"),
    ),
  );

  return yield* response.text;
});

const outcome = (body: string) =>
  body.includes("Crash.RateLimited")
    ? "limited"
    : body.includes('"_tag":"Success"')
      ? "taken"
      : "refused";

const planted = ["Quendolin", "Amselreuter", "10.11.12.13"];

describe("CrashReports", () => {
  layer(server)((it) => {
    it.effect("writes each report as a span, and nothing of a payload that carries text", () =>
      Effect.gen(function* () {
        const { lines, served } = yield* TelemetryTesting.Captured;
        const send = (payload: Forged) => Effect.map(post(payload, "10.11.12.13"), outcome);
        const one = (change: Forged) => ({ reports: [{ ...report, ...change }] });

        const outcomes = {
          taken: yield* send({ reports: [report, { ...report, route: null }] }),
          extra: yield* send({ ...one({ message: "Quendolin" }), account: "Amselreuter" }),
          tag: yield* send(one({ tag: "Quendolin" })),
          file: yield* send(one({ frames: [{ ...report.frames[0], file: "/app/Quendolin.js" }] })),
          route: yield* send(one({ route: "/noten?name=Quendolin" })),
          platform: yield* send(one({ platform: "ios 18.2 Quendolins iPhone" })),
          many: yield* send({ reports: Array.from({ length: 21 }, () => report) }),
          large: yield* send({
            reports: Array.from({ length: 20 }, () => ({
              ...report,
              frames: Array.from({ length: 30 }, () => ({
                file: `${"a".repeat(40)}-${"0".repeat(32)}.js`,
                line: 1_000_000_000,
                col: 1_000_000_000,
              })),
            })),
          }),
        };

        yield* served;

        expect({
          outcomes,
          spans: lines.filter((line) => line === "span Crash.reported").length,
          written: [
            'attribute crash.tag="Sync.PushFailed"',
            'attribute crash.release.build="12"',
            'attribute crash.route="/(tabs)/(noten)/noten/[courseId]"',
            "attribute crash.count=3",
            "48213",
          ].filter((part) => !lines.some((line) => line.includes(part))),
          leaks: TelemetryTesting.holding(lines, [...planted, "undefined"]),
        }).toEqual({
          outcomes: {
            taken: "taken",
            extra: "taken",
            tag: "refused",
            file: "refused",
            route: "refused",
            platform: "refused",
            many: "refused",
            large: "refused",
          },
          spans: 3,
          written: [],
          leaks: [],
        });
      }),
    );

    it.effect("takes a ceiling of sends from one address and still takes another's", () =>
      Effect.gen(function* () {
        const send = (address: string) => Effect.map(post({ reports: [report] }, address), outcome);

        const sends = yield* Effect.forEach(
          Array.from({ length: Limits.perClient + 1 }, () => "10.0.0.1"),
          send,
          { concurrency: 1 },
        );

        expect({
          taken: sends.filter((answer) => answer === "taken").length,
          last: sends.at(-1),
          other: yield* send("10.0.0.2"),
        }).toEqual({ taken: Limits.perClient, last: "limited", other: "taken" });
      }),
    );
  });
});
