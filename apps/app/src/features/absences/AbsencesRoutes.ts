import type { Absence } from "@stu/core";

// Where the Fehlzeiten screens live in the Übersicht's and Meine Woche's stacks, so every link to
// one names it the same. The list and the sheet take the term as their `halbjahr` param.

export * as AbsencesRoutes from "./AbsencesRoutes.ts";

export const list = "/fehlzeiten";

/** The list's `ansicht` param for one term's days. Without it, the list shows what is open. */
export const termView = "halbjahr";

/** The sheet that notes an absence in the term, or in the term the list would show. */
export const add = (termId?: string) => ({
  pathname: "/fehlzeiten/neu" as const,
  params: termId === undefined ? {} : { halbjahr: termId },
});

/** An absence's signatures. */
export const signatures = (id: string) => `/fehlzeiten/${id}/unterschriften` as const;

/** Whose field the signing page shows, as its address names them. */
export const asked = (signer: Absence.Signer): string => {
  switch (signer._tag) {
    case "Parent":
      return "eltern";
    case "ClassTeacher":
      return "klassenlehrkraft";
    case "Teacher":
      return `kurs-${signer.courseId}`;
  }
};

/** The page a signer signs on, over the whole screen. */
export const sign = (id: string, signer: Absence.Signer) => ({
  pathname: "/fehlzeiten/[id]/unterschreiben" as const,
  params: { id, wer: asked(signer) },
});
