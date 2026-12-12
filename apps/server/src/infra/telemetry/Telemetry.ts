import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Otlp from "effect/observability/Otlp";
import * as OtlpSerialization from "effect/observability/OtlpSerialization";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";
import { Textless } from "@stu/sync";
import { Deployment } from "../config/Deployment.ts";

/**
 * Span attributes that hold what a client sent: a URL's query, a request's path, host and user
 * agent. Requests to WebUntis keep their path and host, which the import chose.
 */
const dropped = (kind: Tracer.SpanKind, key: string) =>
  key === "url.query" ||
  key === "user_agent.original" ||
  (kind === "server" && (key === "url.full" || key === "url.path" || key === "server.address"));

/**
 * `fiber` as a logger sees it, with the request logger's `http.url` as the route the request
 * matched, such as `/api/auth/*`, because the path itself is whatever the client typed.
 */
const routed = (fiber: Fiber.Fiber<unknown, unknown>): Fiber.Fiber<unknown, unknown> => {
  const annotations = fiber.getRef(References.CurrentLogAnnotations);

  if (!Object.hasOwn(annotations, "http.url")) return fiber;

  const span = Context.getOrUndefined(fiber.context, Tracer.ParentSpan);
  const route = span?._tag === "Span" ? span.attributes.get("http.route") : undefined;
  const shown = { ...annotations, "http.url": Predicate.isString(route) ? route : "unmatched" };

  // A logger reads the fiber's annotations through `getRef`; everything else stays the fiber's.
  return Object.create(fiber, {
    getRef: {
      value: <A>(reference: Context.Reference<A>) =>
        reference === References.CurrentLogAnnotations ? shown : fiber.getRef(reference),
    },
  });
};

/**
 * Wraps the current loggers and tracer, so that what they write holds no free text from a failure
 * (`Textless`), wherever it sits: a log line's message, cause and annotations, a failed span's
 * exit and a span's attributes. A URL leaves without its query. Messages and annotations stay
 * as the call site wrote them otherwise; `schnau/constant-log-message` keeps values out of them.
 */
export const textless = Layer.effectContext(
  Effect.gen(function* () {
    const loggers = yield* Logger.CurrentLoggers;
    const tracer = yield* Tracer.Tracer;

    const wrapped = new Set(
      [...loggers].map((logger) => {
        const textless = Textless.logger(logger);

        return Logger.make((options) => textless.log({ ...options, fiber: routed(options.fiber) }));
      }),
    );

    const textlessTracer = Tracer.make({
      context: tracer.context,
      span: (options) => {
        const span = tracer.span(options);
        const end = span.end.bind(span);
        const set = span.attribute.bind(span);

        span.end = (endTime, exit) =>
          end(
            endTime,
            Exit.isFailure(exit) ? exit.cause.pipe(Textless.withoutText, Exit.failCause) : exit,
          );

        // A URL's query holds whatever a client typed.
        span.attribute = (key, value) => {
          if (dropped(options.kind, key)) return;

          set(
            key,
            key === "url.full" && Predicate.isString(value)
              ? value.replace(/[?#].*$/su, "")
              : Textless.value(value),
          );
        };

        return span;
      },
    });

    return Context.make(Logger.CurrentLoggers, wrapped).pipe(
      Context.add(Tracer.Tracer, textlessTracer),
    );
  }),
);

// The OpenTelemetry spec defaults each signal's exporter to `otlp`, and Effect defaults it to none.
// With the spec's default, `OTEL_EXPORTER_OTLP_ENDPOINT` alone turns export on.
const specDefaults = ConfigProvider.layerAdd(
  ConfigProvider.fromUnknown({
    OTEL_TRACES_EXPORTER: "otlp",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_METRICS_EXPORTER: "otlp",
  }),
);

/**
 * The exporters' client, with a deadline. An exporter whose batch fills starts another export
 * without waiting for the last, so a collector that takes requests and never answers would
 * otherwise pile them up in memory. A failed export drops its batch.
 */
const exportClient = Layer.effect(HttpClient.HttpClient)(
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.transform((response, request) =>
      Effect.timeoutOrElse(response, {
        duration: "5 seconds",
        orElse: () =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, description: "no answer" }),
            }),
          ),
      }),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

const otlp = Layer.unwrap(
  Effect.map(Deployment.Current, ({ revision, environment }) =>
    Otlp.layerFromConfig({
      resource: {
        serviceName: "studienbuch-server",
        serviceVersion: revision,
        attributes: { "deployment.environment.name": environment },
      },
    }),
  ),
).pipe(Layer.provide([OtlpSerialization.layerProtobuf, exportClient, specDefaults]));

/**
 * Exports traces, logs and metrics over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and does
 * nothing otherwise, through `textless`. Closing the layer flushes what is buffered.
 */
export const layer = textless.pipe(Layer.provide(otlp));

export * as Telemetry from "./Telemetry.ts";
