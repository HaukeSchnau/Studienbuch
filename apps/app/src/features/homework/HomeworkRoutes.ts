import { CivilTime } from "@stu/core";

// Where homework's screens live in the Übersicht's and Meine Woche's stacks, so every link to one
// names it the same.

export * as HomeworkRoutes from "./HomeworkRoutes.ts";

export const list = "/hausaufgaben";

export const add = "/hausaufgaben/neu";

/**
 * The add sheet for homework given in a course's lesson on `givenOn`, as "Hausaufgabe eintragen" on
 * that lesson opens it (`HomeworkInput.Params`).
 */
export const addFor = (courseId: string, givenOn: CivilTime.PlainDate) =>
  ({ pathname: add, params: { courseId, givenOn: CivilTime.format(givenOn) } }) as const;

/** The course choice, from the sheet that has no course to offer, and back to it afterwards. */
export const chooseCourses = {
  pathname: "/profil-bearbeiten",
  params: { danach: "hausaufgabe" },
} as const;

export const detail = (id: string) => `/hausaufgaben/${id}` as const;

export const edit = (id: string) => `/hausaufgaben/${id}/bearbeiten` as const;

/** The list's `ansicht` param while the sheet beside it was touched last. */
export const sheetView = "aufgabe";

/** The list with a homework's sheet beside it, where two pages fit. */
export const beside = (id: string) =>
  ({ pathname: list, params: { aufgabe: id, ansicht: sheetView } }) as const;
