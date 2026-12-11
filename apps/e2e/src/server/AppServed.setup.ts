/**
 * Playwright's global setup. It ends the run before the first scenario when the server under test
 * doesn't serve the app, such as a dev instance whose Metro isn't running, with the server's answer,
 * which names the command that starts it.
 */
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";
import { RunSchool } from "../school/RunSchool.ts";

class AppNotServed extends Schema.TaggedError<AppNotServed, { readonly brand: unique symbol }>()(
  "Server.AppNotServed",
  {
    message: Schema.String,
  },
) {}

const check = Effect.gen(function* () {
  const url = new URL("/app/", RunSchool.origin);
  const response = yield* HttpClient.get(url);

  if (response.status === 200) return;

  return yield* AppNotServed.make({
    message: `${url.href} answered ${response.status}:\n${yield* response.text}`,
  });
});

export default () => Effect.runPromise(check.pipe(Effect.provide(FetchHttpClient.layer)));
