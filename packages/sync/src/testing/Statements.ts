import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";

export * as Statements from "./Statements.ts";

/** How many SQL statements `effect` sends, each of which is a span of kind `client`. */
export const count = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    let sent = 0;

    const tracer = Tracer.make({
      span: (options) => {
        if (options.kind === "client") sent += 1;

        return new Tracer.NativeSpan(options);
      },
    });

    return Effect.map(Effect.withTracer(effect, tracer), () => sent);
  });
