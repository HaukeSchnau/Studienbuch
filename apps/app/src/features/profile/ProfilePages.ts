/** The pages that stand beside Profil's list where two fit, and what each is on a phone. */
import type { Href } from "expo-router";

export * as ProfilePages from "./ProfilePages.ts";

/** Profil's param for the page beside the list (`useSecond`). */
export const param = "seite";

export type Name = "geraete" | "adresse" | "ueber" | "diagnose" | "loeschen";

export const routes: Readonly<Record<Name, Href>> = {
  // Outside the tabs, because it opens while the notebook is locked too.
  geraete: "/notizbuch-schluessel",
  adresse: "/e-mail-adresse",
  ueber: "/ueber",
  diagnose: "/diagnose",
  loeschen: "/konto-loeschen",
};

export const isName = (name: string | undefined): name is Name =>
  name !== undefined && Object.hasOwn(routes, name);
