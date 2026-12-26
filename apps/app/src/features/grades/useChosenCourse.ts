import { useLocalSearchParams } from "expo-router";

import { useSecond } from "../../ui/useSecond.ts";
import type { Gradebook } from "./Gradebook.ts";
import { GradesRoutes } from "./GradesRoutes.ts";

/**
 * The course that stands beside the list: the one the student chose, else the list's first. In another
 * Halbjahr it is the one of the same subject, which may be another course.
 */
export function useChosenCourse(
  /** In the list's order. */
  courses: ReadonlyArray<Gradebook.CourseBook>,
  books: ReadonlyArray<Gradebook.TermBook>,
  termId: string | undefined,
) {
  const { kurs } = useLocalSearchParams<{ kurs?: string }>();
  const subject = books.flatMap((book) => book.courses).find(({ id }) => id === kurs)?.subjectId;

  const asked =
    courses.find(({ id }) => id === kurs) ??
    courses.find(({ subjectId }) => subjectId !== undefined && subjectId === subject);

  const chosen = (asked ?? courses[0])?.id;

  const second = useSecond({
    param: GradesRoutes.param,
    chosen,
    gone: kurs !== undefined && asked === undefined,
    detail: (id) => GradesRoutes.course(id, termId),
  });

  return { ...second, chosen };
}
