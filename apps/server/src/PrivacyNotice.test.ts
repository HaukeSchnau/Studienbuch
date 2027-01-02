import * as NodeServices from "@effect/platform-node/NodeServices";
import { Accounts } from "@stu/api/Accounts";
import { Inactivity, Timetable } from "@stu/core";
import { Compaction } from "@stu/sync/server";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { Deletion } from "./account/Deletion.ts";
import { FreshSignIn } from "./auth/FreshSignIn.ts";
import { SourceStore } from "./import/source/SourceStore.ts";
import { KeyStore } from "./keys/KeyStore.ts";
import { DeletionList } from "./restore/DeletionList.ts";
import { AccessCodes } from "./school/AccessCodes.ts";
import { SchoolExit } from "./school/SchoolExit.ts";

/** The page's words, without its markup, and those of section 5 alone. */
const notice = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const source = yield* fs.readFileString(
    path.join(import.meta.dirname, "../../web/src/features/legal/Datenschutz.tsx"),
  );

  const words = source
    .replaceAll(/<[^>]*>|\{" "\}/gu, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll(/\s+/gu, " ");

  return {
    words,
    section: words.slice(words.indexOf("5. Speicherdauer"), words.indexOf("6. Ihre Rechte")),
  };
});

/** A period in hours as the notice spells it. What expires waits up to an hour for its job. */
const untilSwept = (lifetime: Duration.Duration) =>
  ["null", "einer", "zwei", "drei", "vier"][Math.ceil(Duration.toHours(lifetime)) + 1];

/** Each period of section 5 in its words, built from the constant that the deletion goes by. */
const periods = [
  `sonst bis ${Inactivity.months} Monate nach der letzten Nutzung`,
  `Vergangene Stunden und Vertretungen ${Timetable.keptDays} Tage`,
  `Antworten des Stundenplansystems ${SourceStore.keptDays} Tage`,
  `Server-Protokolle und Absturzberichte bis zu ${SchoolExit.lasting.logs} Tage`,
  `Datensicherungen bis zu ${SchoolExit.lasting.backups} Tage`,
  `sobald sie mehr als ${Timetable.keptDays} Tage zurückliegen`,
  `sobald sie mehr als ${SourceStore.keptDays} Tage alt sind`,
  `in den letzten ${FreshSignIn.newPasswordHours} Stunden zurückgesetzt`,
  `Hat sich ${Inactivity.months} Monate lang kein Gerät`,
  `bleiben mindestens ${Inactivity.warningDays} Tage`,
  `spätestens ${untilSwept(AccessCodes.reservationLifetime)} Stunden nach der letzten Anmeldung`,
  `nach spätestens ${untilSwept(Duration.minutes(Accounts.codeMinutes))} Stunden`,
  `${Compaction.commandDays} Tage, nachdem der Server die Änderung beantwortet hat`,
  `Abrufen Ihrer Schlüsselsicherung: nach ${KeyStore.fetchMonths} Monaten`,
  `wenn es sich ${Compaction.clientMonths} Monate lang nicht gemeldet hat`,
  `behalten wir ${Compaction.tombstoneDays} Tage lang nur einen Vermerk`,
  `innerhalb von ${Deletion.deletedMonths} Monaten wieder verbinden`,
  `in den ${Deletion.endedDays} Tagen davor gezielt für Ihr Konto beendet`,
  `innerhalb von ${Deletion.deletedMonths} Monaten danach wieder verbindet`,
  `bis zu ${Deletion.deletedMonths} Monate, ohne Kennung des Kontos`,
  `bis zu ${Deletion.endedDays} Tage mit Bezug zum Konto`,
  `und danach ${KeyStore.keptDays} Tage, längstens`,
  `Datensicherungen bewahren wir bis zu ${SchoolExit.lasting.backups} Tage auf`,
  `die verschlüsselte Bilddatei spätestens ${SchoolExit.lasting.photos} Tage danach`,
  `bleibt darin bis zu ${SchoolExit.lasting.backups} Tage länger`,
  // The server's days and up to three more, as the store's own cleanup needs when the server is off.
  `bis zu ${DeletionList.keptDays + 3} Tage außerhalb der Datenbank`,
  `Absturzberichte bewahren wir bis zu ${SchoolExit.lasting.logs} Tage auf`,
];

const anyPeriod =
  /(?:\d+|ein(?:e[mnrs]?)?|zwei|drei|vier|fünf|sechs|sieben) (?:Stunde|Tag|Woche|Monat|Jahr)(?:e?n?)\b/gu;

layer(NodeServices.layer)("The privacy notice", (it) => {
  it.effect.each(periods)("names the period the code goes by: %s", (period) =>
    Effect.gen(function* () {
      expect((yield* notice).section).toContain(period);
    }),
  );

  it.effect("names no period in section 5 that no constant stands for", () =>
    Effect.gen(function* () {
      const { section } = yield* notice;
      const rest = periods.reduce((text, period) => text.replaceAll(period, "|"), section);

      expect(rest.match(anyPeriod) ?? []).toEqual([]);
    }),
  );

  it.effect("names the same days for logs outside section 5", () =>
    Effect.gen(function* () {
      const named = (yield* notice).words.matchAll(/nach höchstens (?<days>\d+) Tagen/gu);

      expect(Array.from(named, ({ groups }) => Number(groups?.["days"]))).toEqual(
        Array.from({ length: 3 }, () => SchoolExit.lasting.logs),
      );
    }),
  );
});
