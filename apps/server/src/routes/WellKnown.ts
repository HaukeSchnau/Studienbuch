import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { NativeApps } from "../auth/NativeApps.ts";

/**
 * When `security.txt` stops counting. RFC 9116 asks for less than a year ahead, and
 * `WellKnown.test.ts` fails 30 days before it, so a release moves it on before it lapses.
 */
export const securityTxtExpires = "2027-11-30T23:00:00.000Z";

/** Where vulnerability reports go (RFC 9116): Urbs UG's mailbox, as the legal thread named it. */
const securityTxt = [
  "Contact: mailto:info@urbs.one",
  `Expires: ${securityTxtExpires}`,
  "Preferred-Languages: de, en",
  "",
].join("\n");

/**
 * `security.txt` on whatever origin asks, and the files iOS and Android fetch from the
 * environment's own host before they offer its passkeys (and in M3 its saved Notfallkarte) inside
 * the native apps. A wrong app entry fails silently: no passkey sheet, no save sheet. The app files
 * answer 200 with JSON and never redirect.
 */
export const layer = Layer.unwrap(
  Effect.map(NativeApps.config, (apps) =>
    Layer.mergeAll(
      HttpRouter.add(
        "GET",
        "/.well-known/security.txt",
        HttpServerResponse.text(securityTxt, { contentType: "text/plain; charset=utf-8" }),
      ),
      HttpRouter.add(
        "GET",
        "/.well-known/apple-app-site-association",
        HttpServerResponse.jsonUnsafe({ webcredentials: { apps: apps.ios } }),
      ),
      HttpRouter.add(
        "GET",
        "/.well-known/assetlinks.json",
        HttpServerResponse.jsonUnsafe(
          apps.android.map((app) => ({
            relation: [
              "delegate_permission/common.handle_all_urls",
              "delegate_permission/common.get_login_creds",
            ],
            target: {
              namespace: "android_app",
              package_name: app.package,
              sha256_cert_fingerprints: app.sha256,
            },
          })),
        ),
      ),
    ),
  ),
);

export * as WellKnown from "./WellKnown.ts";
