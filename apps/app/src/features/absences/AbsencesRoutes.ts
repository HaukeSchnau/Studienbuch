// Where the Fehlzeiten screens live in the Übersicht's and Meine Woche's stacks, so every link to
// one names it the same. The list and the sheet take the term as their `halbjahr` param.

export * as AbsencesRoutes from "./AbsencesRoutes.ts";

export const list = "/fehlzeiten";

/** The sheet that notes an absence in the term, or in the term the list would show. */
export const add = (termId?: string) => ({
  pathname: "/fehlzeiten/neu" as const,
  params: termId === undefined ? {} : { halbjahr: termId },
});

/** An absence's signatures. */
export const signatures = (id: string) => `/fehlzeiten/${id}/unterschriften` as const;

/** The page the next signer signs on, over the whole screen. */
export const sign = (id: string) => `/fehlzeiten/${id}/unterschreiben` as const;
