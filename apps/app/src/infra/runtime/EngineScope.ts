import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

export * as EngineScope from "./EngineScope.ts";

/**
 * The scope of the account's running engine. Work that belongs to the account, such as publishing
 * its keys, forks into it, so sign-out stops it with the engine.
 */
export class Service extends Context.Service<Service, Scope.Scope>()(
  "@stu/app/infra/runtime/EngineScope/Service",
) {}

/**
 * Runs `effect` in the engine's scope and waits for it. A screen that unmounts meanwhile stops
 * waiting but not the effect, and sign-out, which closes the engine, still ends it. Every write a
 * screen starts goes through here, or a sheet closed with its press loses it. The atom's context is
 * gone by then too, so such a write sets other atoms through the registry.
 */
export const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Service, (scope) => Effect.flatMap(Effect.forkIn(effect, scope), Fiber.join));
