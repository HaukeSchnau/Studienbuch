import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Directory, File } from "expo-file-system";
import { defaultDatabaseDirectory } from "expo-sqlite";

import { excludeDatabases } from "../device/files.ts";
import type { CrashReports } from "./CrashReports.ts";

// Files beside the databases, which both platforms leave out of backups (`files.ts`), so no report
// outlives its days in one. Written at once, because React Native ends the app right after a fatal
// error. `crash-storage.web.ts` is the browser's.

const directory = `file://${String(defaultDatabaseDirectory)}`;

const fileOf = (entry: CrashReports.Entry) => new File(directory, `crash-reports-${entry}.json`);

/** A phone keeps its reports: its accounts are never a public computer's. */
export const holdsAtStart: CrashReports.Holding = "kept";

export const crashStorage: CrashReports.Storage = {
  read: (entry) =>
    Option.liftThrowable(() => {
      const file = fileOf(entry);

      return file.exists ? file.textSync() : null;
    })().pipe(Option.flatMap(Option.fromNullishOr)),
  write: (entry, value) => {
    const file = fileOf(entry);

    const written = Option.match(value, {
      onNone: () =>
        Effect.try(() => {
          if (file.exists) file.delete();
        }),
      onSome: (text) =>
        Effect.try(() =>
          new Directory(directory).create({ intermediates: true, idempotent: true }),
        ).pipe(
          // Before the first sign-in no database has done it yet.
          Effect.andThen(excludeDatabases),
          Effect.andThen(Effect.try(() => file.writeSync(text))),
        ),
    });

    Effect.runSync(Effect.ignore(written));
  },
};
