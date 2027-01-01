import { useLocalSearchParams } from "expo-router";

import { useSecond } from "../../ui/useSecond.ts";
import type { Gradebook } from "./Gradebook.ts";
import { GradesRoutes } from "./GradesRoutes.ts";

/** What choosing asks of a course. */
type Known = Pick<Gradebook.CourseBook, "id" | "subjectId">;

/**
 * The course of `courses` that `asked` means: that one, or in another Halbjahr the one of the same subject,
 * which may be another course. `all` holds the courses of every Halbjahr.
 */
export const meant = <A extends Known>(
  courses: ReadonlyArray<A>,
  all: ReadonlyArray<Known>,
  asked: string | undefined,
): A | undefined => {
  const subject = all.find(({ id }) => id === asked)?.subjectId;

  return (
    courses.find(({ id }) => id === asked) ??
    courses.find(({ subjectId }) => subjectId !== undefined && subjectId === subject)
  );
};

/**
 * The course that stands beside the list: the one the student chose (`meant`), else the list's first where
 * the list `offers` one.
 */
export function useChosenCourse(
  /** In the list's order. */
  courses: ReadonlyArray<Gradebook.CourseBook>,
  books: ReadonlyArray<Gradebook.TermBook>,
  termId: string | undefined,
  offers: boolean,
) {
  const { kurs } = useLocalSearchParams<{ kurs?: string }>();

  const asked = meant(
    courses,
    books.flatMap((book) => book.courses),
    kurs,
  );

  const chosen = (asked ?? (offers ? courses[0] : undefined))?.id;

  const second = useSecond({
    param: GradesRoutes.param,
    chosen,
    gone: kurs !== undefined && asked === undefined,
    detail: (id) => GradesRoutes.course(id, termId),
  });

  return { ...second, chosen };
}
