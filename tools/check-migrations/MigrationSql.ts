// drizzle-kit joins a migration's statements with `--> statement-breakpoint`. A chunk between two
// breakpoints may carry comments above its statement, such as a backfill's reason or a contract
// marker (Contract.ts), and the runner sends the chunk to PostgreSQL as it is.

export interface Chunk {
  /** The chunk's SQL without comments, trimmed. String literals and quoted names stay. */
  readonly code: string;
  readonly comments: ReadonlyArray<string>;
}

/** Splits one chunk into its code and its comments, minding quotes so `--` in a string stays. */
function scan(chunk: string): Chunk {
  let code = "";
  const comments: Array<string> = [];
  let at = 0;

  while (at < chunk.length) {
    const char = chunk[at];
    const pair = chunk.slice(at, at + 2);

    if (char === "'" || char === '"') {
      // A doubled quote inside a literal or a name escapes the quote, so scanning on keeps both.
      const end = chunk.indexOf(char, at + 1);
      const stop = end === -1 ? chunk.length : end + 1;
      code += chunk.slice(at, stop);
      at = stop;
    } else if (pair === "--" || pair === "/*") {
      const end = pair === "--" ? chunk.indexOf("\n", at) : chunk.indexOf("*/", at);
      const stop = end === -1 ? chunk.length : pair === "--" ? end : end + 2;
      comments.push(chunk.slice(at + 2, pair === "--" ? stop : stop - 2).trim());
      // PostgreSQL reads a comment as whitespace, as in `SET/**/NOT NULL`.
      code += " ";
      at = stop;
    } else {
      code += char;
      at += 1;
    }
  }

  return { code: code.trim(), comments };
}

/** A migration.sql's chunks in order, without empty ones. */
export const chunks = (sql: string) =>
  sql
    .split("--> statement-breakpoint")
    .map(scan)
    .filter(({ code, comments }) => code !== "" || comments.length > 0);

/** A string literal's text could read as a keyword, so the patterns see it emptied. */
export const withoutLiterals = (code: string) => code.replaceAll(/'(?:[^']|'')*'/gu, "''");

export * as MigrationSql from "./MigrationSql.ts";
