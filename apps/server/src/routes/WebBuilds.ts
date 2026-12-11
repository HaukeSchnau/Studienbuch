import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as Arr from "effect/Array";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Etag from "effect/http/Etag";
import * as Headers from "effect/http/Headers";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpStaticServer from "effect/http/HttpStaticServer";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import { Deployment } from "../infra/config/Deployment.ts";

/** Where the two web builds live: `apps/web`'s static output and `apps/app`'s Expo web export. */
export interface Roots {
  readonly web: string;
  readonly app: string;
}

// Content-hashed file names, so a cached copy never goes stale.
const immutable = "public, max-age=31536000, immutable";
const revalidate = "no-cache";

// Each page may load only this origin's files and talk only to its server. RNW writes inline styles
// and style attributes. A script injected into any page of this origin could use the browser's keys
// (IndexedDbKeychain.ts) and database, which every page shares, so every page gets a policy.
const policy = (sources: { readonly script: string; readonly img: string }) =>
  [
    "default-src 'self'",
    `script-src ${sources.script}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${sources.img}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");

// The database's wasm needs `wasm-unsafe-eval`.
const appPolicy = policy({ script: "'self' 'wasm-unsafe-eval'", img: "'self' data: blob:" });

const inlineScript = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;

// TanStack Start writes its bootstrap and scroll restoration into each prerendered page as inline
// scripts. The pages allow exactly those, by the hashes of the files this server serves.
const webPolicy = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const files = yield* fs.readDirectory(root, { recursive: true });

  const pages = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".html")),
    (file) => fs.readFileString(path.join(root, file)),
    { concurrency: "unbounded" },
  );

  const scripts = pages.flatMap((html) =>
    Array.from(html.matchAll(inlineScript), ([, script = ""]) => script),
  );

  const hashes = yield* Effect.forEach(
    Arr.dedupe(scripts),
    (script) =>
      Effect.map(
        crypto.digest("SHA-256", new TextEncoder().encode(script)),
        (digest) => `'sha256-${Base64.encode(digest)}'`,
      ),
    { concurrency: "unbounded" },
  );

  return policy({
    script: ["'self'", ...Arr.sort(hashes, Order.String)].join(" "),
    img: "'self' data:",
  });
});

const withPolicy =
  (csp: string) =>
  <E, R>(serve: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.map(serve, HttpServerResponse.setHeader("content-security-policy", csp));

const isNotFound = (error: HttpServerError.HttpServerError) =>
  error.reason._tag === "RouteNotFound";

// A release's files may all carry the same size and mtime as the last release's (the Nix store dates
// every file 1970), so ETags from those alone let a browser keep an old `index.html` whose chunks are
// gone. The release's revision and the directory it serves from tell releases apart.
const releaseEtags = (metadata: Etag.Generator["Service"], revision: string, root: string) => {
  const release = (Hash.string(`${revision}\0${root}`) >>> 0).toString(16);
  const prefixed = (etag: Etag.Etag) => ({ ...etag, value: `${release}-${etag.value}` });

  return Etag.Generator.of({
    fromFileInfo: (info) => Effect.map(metadata.fromFileInfo(info), prefixed),
    fromFileWeb: (file) => Effect.map(metadata.fromFileWeb(file), prefixed),
  });
};

// For the same reason, revalidated files answer by ETag only, never by date.
const withoutDates = Effect.fn("WebBuilds.withoutDates")(function* <E, R>(
  serve: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const headers = Headers.removeMany(request.headers, ["if-modified-since", "if-unmodified-since"]);

  const response = yield* Effect.provideService(
    serve,
    HttpServerRequest.HttpServerRequest,
    request.modify({ headers }),
  );

  return HttpServerResponse.removeHeader(response, "last-modified");
});

/**
 * Serves both web builds from one origin, with no COOP or COEP headers (ADR 0014, D29): the Expo
 * web export under `/app/*` (unknown routes get `index.html`), the console SPA's `_shell.html`
 * under `/console/*`, and the prerendered pages elsewhere, where `/impressum` is `impressum.html`
 * or `impressum/index.html`, whichever the build wrote.
 */
export const layer = (roots: Roots) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const path = yield* Path.Path;
      const { revision } = yield* Deployment.Current;
      const metadata = yield* Etag.Generator;

      const handler = (options: Parameters<typeof HttpStaticServer.make>[0]) =>
        HttpStaticServer.make(options).pipe(
          Effect.provideServiceEffect(
            HttpPlatform.HttpPlatform,
            NodeHttpPlatform.make.pipe(
              Effect.provideService(Etag.Generator, releaseEtags(metadata, revision, options.root)),
            ),
          ),
          Effect.map((serve) =>
            options.cacheControl === revalidate ? withoutDates(serve) : serve,
          ),
        );

      const files = (options: Parameters<typeof HttpStaticServer.make>[0]) =>
        Effect.map(handler(options), (serve) =>
          Effect.catch(serve, HttpServerRespondable.toResponse),
        );

      const app = router.prefixed("/app");
      const withAppPolicy = withPolicy(appPolicy);
      const appAssets = withAppPolicy(yield* files({ root: roots.app, cacheControl: immutable }));
      yield* app.add("GET", "/_expo/static/*", appAssets);
      yield* app.add("GET", "/assets/*", appAssets);

      const appPages = yield* files({ root: roots.app, spa: true, cacheControl: revalidate });

      // A link to /app moves to /app/ for good, query and all. The service worker may also answer
      // /app itself, so it starts offline from there too, which its file under /app/ alone can't.
      yield* app.add(
        "GET",
        "/*",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          // Absolute behind a prefixed router; the base only parses a relative one.
          const { pathname, search } = new URL(request.originalUrl, "http://localhost");

          if (pathname === "/app/sw.js") {
            return yield* Effect.map(
              appPages,
              HttpServerResponse.setHeader("service-worker-allowed", "/app"),
            );
          }

          if (pathname !== "/app") return yield* appPages;

          return HttpServerResponse.redirect(`/app/${search}`, {
            status: 308,
            headers: { "cache-control": "public, max-age=31536000" },
          });
        }).pipe(withAppPolicy),
      );

      const consoleShell = {
        root: roots.web,
        index: "_shell.html",
        spa: true,
        cacheControl: revalidate,
      };

      const withWebPolicy = withPolicy(yield* webPolicy(roots.web));
      yield* router.add("GET", "/console/*", withWebPolicy(yield* files(consoleShell)));
      yield* router.add(
        "GET",
        "/assets/*",
        withWebPolicy(yield* files({ root: roots.web, cacheControl: immutable })),
      );

      const page = yield* handler({ root: roots.web, cacheControl: revalidate });
      yield* router.add(
        "GET",
        "/*",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const [pathname = "/", ...query] = request.url.split("?");
          const search = query.length > 0 ? `?${query.join("?")}` : "";

          const [first = pathname, ...rest] =
            path.extname(pathname) !== ""
              ? [pathname]
              : pathname.endsWith("/")
                ? [`${pathname}index.html`]
                : [`${pathname}.html`, `${pathname}/index.html`];

          const serve = (candidate: string) =>
            Effect.provideService(
              page,
              HttpServerRequest.HttpServerRequest,
              request.modify({ url: candidate + search }),
            );

          return yield* rest.reduce(
            (previous, candidate) => Effect.catchIf(previous, isNotFound, () => serve(candidate)),
            serve(first),
          );
        }).pipe(Effect.catch(HttpServerRespondable.toResponse), withWebPolicy),
      );
    }),
  );

export * as WebBuilds from "./WebBuilds.ts";
