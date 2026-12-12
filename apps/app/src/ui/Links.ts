import * as Option from "effect/Option";
import { Linking, Platform } from "react-native";

import { ServerOrigin } from "../infra/api/ServerOrigin.ts";
import { BuildInfo } from "../infra/updates/BuildInfo.ts";

// Ways out of the app: pages of the server's own site, opened in the browser, and mails to us,
// written in the device's mail app. A mail's text never passes our server, so nothing of it is
// stored or logged there (Datenschutz, "Kontaktaufnahme").

export * as Links from "./Links.ts";

const pages = [
  { label: "Impressum", path: "/impressum" },
  { label: "Datenschutz", path: "/datenschutz" },
] as const;

/** Impressum and Datenschutz on this app's server. None in a native build that names no server. */
export const legal = pages.flatMap((page) =>
  Option.match(ServerOrigin.origin, {
    onNone: () => [],
    onSome: (origin) => [{ ...page, href: new URL(page.path, origin).href }],
  }),
);

/**
 * The store page of this native build. Play finds the app by its package, the app config's
 * `identity`. The App Store id is the record .calder/ci.ts uploads to; if the app ships under
 * another record, such as "IGS Lilienthal", it changes here.
 */
export const store =
  Platform.OS === "ios"
    ? "https://apps.apple.com/app/id6751515035"
    : "https://play.google.com/store/apps/details?id=dev.schnau.studienbuch";

const newTab = { target: "_blank", rel: "noopener" } as const;

/**
 * A pressable's props that leave the app for `href`, a page or a `mailto:` address. On the web they
 * make an anchor, which the browser follows as any link and whose address a student can copy: a
 * page opens in a new tab, so the app keeps its place, and a mail goes to the mail app. On the
 * phones a press opens the browser or the mail app.
 */
export const press = (href: string) =>
  Platform.OS !== "web"
    ? { onPress: () => void Linking.openURL(href) }
    : href.startsWith("mailto:")
      ? { href }
      : { href, hrefAttrs: newTab };

/** What `press` gives, for a component that takes a way out of the app. */
export type Press = ReturnType<typeof press>;

/** Urbs UG's address, as on the landing page (apps/web, `Site.email`) and in the Impressum. */
export const email = "info@urbs.one";

/** A new mail to us, with the subject and the start of the text filled in. */
export const mail = (subject: string, body?: string) =>
  `mailto:${email}?${[
    `subject=${encodeURIComponent(subject)}`,
    ...(body === undefined ? [] : [`body=${encodeURIComponent(body)}`]),
  ].join("&")}`;

/**
 * A mail to us about the app: the subject, a greeting to start from, room for the student's own
 * words, then `facts` and which app it is about, as "Studienbuch 2.0.0 (12), iOS 18.2", so a reply
 * knows which app the student means.
 */
export const supportMail = (subject: string, opening: string, facts: ReadonlyArray<string> = []) =>
  mail(
    subject,
    `${opening}\n\n\n\n${[...facts, `Studienbuch ${BuildInfo.label}, ${BuildInfo.system}`].join("\n")}`,
  );
