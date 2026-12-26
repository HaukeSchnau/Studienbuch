// Where the new Halbjahr's course step lives, a page of the tab it was opened from.

export * as TermChangeRoutes from "./TermChangeRoutes.ts";

/** The course step for one Halbjahr, which stays open whatever the app or another device saves. */
export const courses = (termId: string) =>
  ({ pathname: "/neues-halbjahr", params: { halbjahr: termId } }) as const;
