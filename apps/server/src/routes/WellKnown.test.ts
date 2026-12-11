import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, it, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { WellKnown } from "./WellKnown.ts";

const server = HttpRouter.serve(WellKnown.layer, {
  disableLogger: true,
  disableListenLog: true,
}).pipe(Layer.provideMerge(NodeHttpServer.layerTest));

const securityTxt = Effect.gen(function* () {
  const response = yield* (yield* HttpClient.HttpClient).get("/.well-known/security.txt");

  return {
    status: response.status,
    type: response.headers["content-type"],
    fields: (yield* response.text).split("\n").filter((line) => line !== ""),
  };
});

layer(server)("WellKnown", (it) => {
  it.effect("serves security.txt with Urbs's contact as UTF-8 text", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* securityTxt, {
        status: 200,
        type: "text/plain; charset=utf-8",
        fields: [
          "Contact: mailto:info@urbs.one",
          `Expires: ${WellKnown.securityTxtExpires}`,
          "Preferred-Languages: de, en",
        ],
      });
    }),
  );
});

// On today's clock on purpose: it fails 30 days before the file lapses, so it is moved on in time.
it.live("security.txt expires no sooner than 30 days from today", () =>
  Effect.gen(function* () {
    const expires = DateTime.makeUnsafe(WellKnown.securityTxtExpires);
    const left = DateTime.distance(yield* DateTime.now, expires);

    assert.isTrue(
      Duration.isGreaterThanOrEqualTo(left, Duration.days(30)),
      `Move WellKnown.securityTxtExpires on to less than a year from today; it is ${WellKnown.securityTxtExpires}`,
    );
  }),
);
