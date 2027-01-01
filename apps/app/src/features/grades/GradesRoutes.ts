// Where the Noten screens live in their tab's stack, so every link to one names it the same. The
// term is a param, so a link names the Halbjahr it was opened from.

export * as GradesRoutes from "./GradesRoutes.ts";

export const tab = "/noten";

/** Noten on one Halbjahr. */
export const term = (termId: string) =>
  ({ pathname: "/noten", params: { halbjahr: termId } }) as const;

/**
 * The steps that enter or change an ended Halbjahr's courses ("Kurse eintragen"). They start from the
 * Jahrgang the student had then, as far as Noten knows it.
 */
export const past = (termId: string, gradeLevel: number) =>
  ({ pathname: "/kurse-eintragen", params: { halbjahr: termId, jahrgang: gradeLevel } }) as const;

/** A course's page in a term, or in the term Noten would show. */
export const course = (courseId: string, termId: string | undefined) => ({
  pathname: "/noten/[courseId]" as const,
  params: termId === undefined ? { courseId } : { courseId, halbjahr: termId },
});

/** Noten's param for the course that stands beside the list (`useSecond`). */
export const param = "kurs";

/** Noten on a Halbjahr with a course beside the list, where two pages fit. */
export const beside = (courseId: string, termId: string | undefined) => ({
  pathname: "/noten" as const,
  params: {
    [param]: courseId,
    ansicht: param,
    ...(termId === undefined ? null : { halbjahr: termId }),
  },
});

/** The sheet that enters a grade of the course in the term. */
export const add = (courseId: string, termId: string) =>
  ({ pathname: "/noten/[courseId]/neu", params: { courseId, halbjahr: termId } }) as const;

/** The same sheet before a course is picked, from a Halbjahr without a grade. */
export const addAny = (termId: string) =>
  ({ pathname: "/noten/neu", params: { halbjahr: termId } }) as const;

/** The sheet that enters the Abitur exam result of a subject. */
export const exam = (subjectId: string) =>
  ({ pathname: "/noten/pruefung/[subjectId]", params: { subjectId } }) as const;

/** The sheet that corrects or deletes a grade. */
export const edit = (courseId: string, id: string) =>
  ({ pathname: "/noten/[courseId]/[id]", params: { courseId, id } }) as const;
