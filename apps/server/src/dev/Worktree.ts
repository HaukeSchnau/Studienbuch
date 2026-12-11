/**
 * The worktree a dev instance serves. devenv names it in `STUDIENBUCH_DEV_WORKTREE` and nothing else
 * sets it, so previews, beta and production never say it. Agents run several instances on one host,
 * and an instance that restarted could answer on a port another worktree's agent still used; each
 * answer naming its worktree turns that into a visible mismatch, which `dev-url` checks.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

export * as Worktree from "./Worktree.ts";

/** The worktree's directory name, on a dev instance only. */
export const name = Config.option(Config.String("STUDIENBUCH_DEV_WORKTREE"));

// devenv's `dev-url` reads it.
const header = "x-studienbuch-worktree";

/** On a dev instance, every answer carries `header`. Elsewhere it adds nothing. */
export const layer = name.pipe(
  Effect.map(
    Option.match({
      onNone: () => Layer.empty,
      onSome: (worktree) =>
        HttpRouter.middleware(
          (app) =>
            Effect.andThen(
              HttpEffect.appendPreResponseHandler((_, response) =>
                Effect.succeed(HttpServerResponse.setHeader(response, header, worktree)),
              ),
              app,
            ),
          { global: true },
        ),
    }),
  ),
  Layer.unwrap,
);
