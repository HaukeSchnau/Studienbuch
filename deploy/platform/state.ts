import * as Cloudflare from "@alchemy.run/cloudflare";
import * as State from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * `STUDIENBUCH_STATE=previews`, in the env file that previews get: their state is in a store of its own.
 * `alchemy state list` loads the stack without a stage, so the file says which store it is.
 */
export const forPreviews = Config.option(Config.Literal("previews", "STUDIENBUCH_STATE")).pipe(
  Effect.map(Option.isSome),
);

/** The previews' store, by its address and token alone, so nothing here signs in to Cloudflare. */
const previews = Layer.effect(
  State.State,
  Effect.gen(function* () {
    const url = yield* Config.String("ALCHEMY_STATE_STORE_URL");
    const authToken = Redacted.value(yield* Config.Redacted("ALCHEMY_STATE_STORE_TOKEN"));
    return yield* Effect.cached(
      State.makeHttpStateStore({ id: "http", url, authToken }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.orDie,
      ),
    );
  }),
).pipe(Layer.orDie);

/**
 * The fleet's state store for every other stage. Only Alchemy beta.85 or newer may use it: older versions can
 * replace its key.
 */
export const state = Layer.unwrap(
  forPreviews.pipe(
    Effect.orDie,
    Effect.map((forPreviews) =>
      forPreviews ? previews : Cloudflare.state({ workerName: "alchemy-state-store-fleet" }),
    ),
  ),
);
