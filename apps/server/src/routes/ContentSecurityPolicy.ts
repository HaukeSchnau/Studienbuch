import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

type Directive =
  | "default-src"
  | "script-src"
  | "style-src"
  | "img-src"
  | "font-src"
  | "connect-src"
  | "worker-src"
  | "object-src"
  | "base-uri"
  | "form-action"
  | "frame-ancestors";

// `base-uri`, `form-action` and `frame-ancestors` don't fall back to `default-src`.
const closed = {
  "default-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
  "frame-ancestors": "'none'",
};

/** A policy that allows only what `grants` names, each directive's sources as the header spells them. */
export const make = (grants: Partial<Record<Directive, string>>) =>
  Object.entries({ ...closed, ...grants })
    .map(([directive, sources]) => `${directive} ${sources}`)
    .join("; ");

/** Sends `policy` with every response `serve` answers. */
export const set =
  (policy: string) =>
  <E, R>(serve: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.map(serve, HttpServerResponse.setHeader("content-security-policy", policy));

export * as ContentSecurityPolicy from "./ContentSecurityPolicy.ts";
