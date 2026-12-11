import * as Option from "effect/Option";
import { Linking, Platform } from "react-native";

import { ServerOrigin } from "../infra/api/ServerOrigin.ts";
import { BuildInfo } from "../infra/updates/BuildInfo.ts";

// Ways out of the app: pages of the server's own site, opened in the browser, and mails to us,
// written in the device's mail app. A mail's text never passes our server, so nothing of it is
// stored or logged there (Datenschutz, "Kontaktaufnahme").

export * as Links from "./Links.ts";

export const legal = [
  { label: "Impressum", path: "/impressum" },
  { label: "Datenschutz", path: "/datenschutz" },
] as const;

/** The page on this app's server. None in a native build that names no server. */
export const url = (path: string): Option.Option<string> =>
  Option.map(ServerOrigin.origin, (origin) => new URL(path, origin).href);

/**
 * Opens a page in the browser, which on the web is a new tab, so the app keeps its place, or a
 * `mailto:` address in the mail app.
 */
export const open = (href: string) => void Linking.openURL(href);

/**
 * A pressable's props that leave the app for `href`: an anchor on the web, which the browser follows
 * as any link and whose address a student can copy, and `open` on the phones.
 */
export const press = (href: string) =>
  Platform.OS === "web" ? { href } : { onPress: () => open(href) };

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
