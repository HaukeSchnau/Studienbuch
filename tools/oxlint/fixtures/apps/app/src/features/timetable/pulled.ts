declare function sql(text: TemplateStringsArray, ...values: ReadonlyArray<string>): string;

declare function unsafe(text: string): string;

export const byHand = (course: string) => [
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: a course's own id for its space
  sql`insert into sync_space (id, kind, role) values (${course}, 'course', 'reader')`,
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: SQLite's short form
  sql`replace into base_row (space, tbl, id) values (${course}, 'Lesson', 'l-1')`,
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: a quoted name in a schema
  sql`insert or ignore into main."pending_row" (space, tbl, id) values (${course}, 'Exam', 'e-1')`,
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: a row gets another id
  sql`update sync_space set version = 1, id = ${course} where kind = 'course'`,
  // oxlint-disable-next-line studienbuch/no-hand-written-pulled-rows -- fixture: SQL in a plain string
  unsafe("insert into sync_space (id, kind) values ('ma', 'course')"),
];

// No directive: reading, deleting and changing what a pull left is fine.
export const changed = [
  sql`delete from base_row where tbl = 'Lesson'`,
  sql`update sync_space set synced_at = null, first_synced_at = null where id = 'demo'`,
  sql`select id from sync_space where kind = 'course'`,
];
