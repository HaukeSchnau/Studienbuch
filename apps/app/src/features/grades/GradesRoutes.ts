import type { ImperativeRouter } from "expo-router";

// Where the Noten screens live in their tab's stack, so every link to one names it the same. The
// term is a param, so a link names the Halbjahr it was opened from.

export * as GradesRoutes from "./GradesRoutes.ts";

export const tab = "/noten";

/** A course's page in a term, or in the term Noten would show. */
export const course = (courseId: string, termId: string | undefined) => ({
  pathname: "/noten/[courseId]" as const,
  params: termId === undefined ? { courseId } : { courseId, halbjahr: termId },
});

/** The sheet that enters a grade of the course in the term. */
export const add = (courseId: string, termId: string) =>
  ({ pathname: "/noten/[courseId]/neu", params: { courseId, halbjahr: termId } }) as const;

/** The sheet that enters the Abitur exam result of a subject. */
export const exam = (subjectId: string) =>
  ({ pathname: "/noten/pruefung/[subjectId]", params: { subjectId } }) as const;

/** The sheet that corrects or deletes a grade. */
export const edit = (courseId: string, id: string) =>
  ({ pathname: "/noten/[courseId]/[id]", params: { courseId, id } }) as const;

/**
 * Back to the screen before, or to `fallback` when the page was opened by its address and nothing
 * lies behind it in the stack, as on the web after a reload.
 */
export const back = (
  router: ImperativeRouter,
  fallback: typeof tab | ReturnType<typeof course>,
) => {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
};
