declare function sql(text: TemplateStringsArray, ...values: ReadonlyArray<string>): string;

export const byHand = (course: string) =>
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: a course's own id for its space
  sql`insert into sync_space (id, kind, role) values (${course}, 'course', 'reader')`;

// No directive: reading and deleting what a pull left is fine.
export const gone = sql`delete from base_row where tbl = 'Lesson'`;
