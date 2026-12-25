import { describe, expect, it, layer } from "@effect/vitest";
import type { Demo } from "@stu/api/Demo";
import { Course, Enrollment, Studienbuch, Term } from "@stu/core";
import { AccountKey, CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import { Command } from "@stu/sync";
import { Pull, Push, SyncWriter } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Sessions } from "../auth/Sessions.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Access } from "../school/Access.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { DemoAccounts } from "./DemoAccounts.ts";
import { DemoKeys } from "./DemoKeys.ts";
import { DemoNotebooks } from "./DemoNotebooks.ts";
import { DemoSchool } from "./DemoSchool.ts";
import { Seed } from "./Seed.ts";

const demoKeySeed = { DEMO_KEY_SEED: "a demo key seed that is long enough for the tests" };

/** Runs the seed as `prepare` does with these variables, such as beta's `DEMO_PASSWORD`. */
const seedWith = (env: Record<string, string>) =>
  Seed.run.pipe(
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...demoKeySeed, ...env } })),
    ),
  );

const reviewPassword = { DEMO_PASSWORD: "a password long enough for review" };

/** Lena's sessions and passkeys, and whether she has a password. */
const lenasWaysIn = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{
    readonly sessions: number;
    readonly passkeys: number;
    readonly password: boolean;
  }>`
    select
      (select count(*)::int from auth_session where "userId" = 'demo-lena') as sessions,
      (select count(*)::int from auth_passkey where "userId" = 'demo-lena') as passkeys,
      exists (select 1 from auth_account where "userId" = 'demo-lena' and password is not null)
        as password
  `;

  return row;
});

/** A session and a passkey of Lena's, as a sign-in and a registration leave them. */
const signInLena = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.andThen(
    sql`
      insert into auth_session (id, "expiresAt", token, "userId")
      values (gen_random_uuid()::text, now() + interval '1 day', gen_random_uuid()::text, 'demo-lena')
    `,
    sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp")
      values (gen_random_uuid()::text, 'key', 'demo-lena', gen_random_uuid()::text, 0, 'multiDevice', true)
    `,
  ),
);

/** Every space with its version, every row with its version, and the demo accounts. */
const state = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    spaces: yield* sql`
      select kind, id, parent_id as parent, key, version::int as version from space order by id
    `,
    rows: yield* sql`
      select space_id as space, tbl, id, version::int as version from sync_row
      order by space_id, tbl, id
    `,
    members: yield* sql`
      select space_id as space, account_id as account, role from space_member
      order by space_id, account_id
    `,
    accounts: yield* sql`
      select u.id, u.email, d.persona from auth_user u join demo_account d on d.account_id = u.id
      order by u.id
    `,
    keys: yield* sql`
      select account_id as account, generation, record::text as record, created_at as at
      from account_key order by account_id, generation
    `,
  };
});

const decodeRecord = Schema.decodeUnknownEffect(Schema.toCodecJson(AccountKey.Record));

/** The public keys of the account's published generation 0. */
const published = (account: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly record: unknown }>`
      select record from account_key where account_id = ${account} and generation = 0
    `;

    const record = yield* decodeRecord(row?.record);

    return { signingKey: record.signingKey, sealingKey: record.sealingKey };
  });

/** The public keys that the account's root key derives on a beta server. */
const derived = (account: string) =>
  Effect.gen(function* () {
    const rootKey = yield* DemoKeys.rootKey(account);
    const keys = yield* AccountKey.derive(rootKey, account, 0);

    return { signingKey: keys.signingKey, sealingKey: keys.sealingKey };
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: demoKeySeed }))));

const decodeBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.toCodecJson(SealedRow.Envelope));

/** The key of the notebook's epoch 0, from the persona's box, as its device opens it. */
const keyOf = (account: string, notebook: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { keys, record } = yield* DemoKeys.chain(account);

    const [box] = yield* sql<{ readonly data: unknown }>`
      select data from sync_row where space_id = ${notebook} and tbl = '_key'
    `;

    const [epoch] = yield* SpaceKey.openBox(yield* decodeBox(box?.data), notebook, keys, record);

    return epoch?.key ?? Redacted.make(new Uint8Array(32));
  });

/**
 * The persona's notebook as a device holding its root key opens it: the box's key, then every
 * sealed row, as `<table> <JSON>`.
 */
const opened = (account: string, notebook: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const key = yield* keyOf(account, notebook);

    const sealed = yield* sql<{
      readonly id: string;
      readonly envelope: unknown;
      readonly ct: Uint8Array;
    }>`
      select id, envelope, ct from sync_row
      where space_id = ${notebook} and tbl = '' and ct is not null order by id
    `;

    return yield* Effect.forEach(
      sealed,
      (row) =>
        Effect.gen(function* () {
          const envelope = yield* decodeEnvelope(row.envelope);

          const { table, json } = yield* SealedRow.open(
            { space: notebook, id: row.id },
            envelope,
            row.ct,
            key,
          );

          return `${table} ${json}`;
        }),
      { concurrency: 1 },
    );
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: demoKeySeed }))));

/** How many Zeugnisnoten each term holds among a notebook's opened rows. */
const zeugnisnoten = (rows: ReadonlyArray<string>) => {
  const terms: Record<string, number> = {};

  for (const row of rows.filter((each) => each.includes('"endOfTerm":true'))) {
    const term = /"termId":"([^"]+)"/.exec(row)?.[1] ?? "none";
    terms[term] = (terms[term] ?? 0) + 1;
  }

  return terms;
};

/** What the seed needs from the server it runs in. */
const seeding = Layer.mergeAll(
  SchoolTesting.database,
  DemoAccounts.seeding,
  CryptoSuite.layer,
  Layer.succeed(Deployment.Current, { revision: "test", environment: "beta" }),
);

/** The seed's server with the engine's push and pull, for a tester's device. */
const following = Layer.mergeAll(DemoNotebooks.layer, Pull.layer(Studienbuch.schema.contract)).pipe(
  Layer.provideMerge(seeding),
);

/**
 * Writes the persona's notebook as a tester's device does: each row sealed under the notebook's
 * key over the version the device read, and `null` deletes it.
 */
const asTester = (
  persona: Demo.Persona,
  rows: Readonly<Record<string, { readonly table: string; readonly json: string } | null>>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const push = yield* Push.Service;
    const { account, notebook } = DemoSchool.personas[persona];
    const key = yield* keyOf(account, notebook);

    const envelope = SealedRow.Envelope.make({
      format: SealedRow.format,
      suite: CryptoSuite.id,
      keyEpoch: 0,
      author: account,
    });

    const writes = yield* Effect.forEach(
      Object.entries(rows),
      ([id, row]) =>
        Effect.gen(function* () {
          const [stored] = yield* sql<{ readonly version: number }>`
            select version::float8 as version from sync_row
            where space_id = ${notebook} and tbl = '' and id = ${id} and ct is not null
          `;

          const base =
            stored === undefined
              ? Command.Absent.make({})
              : Command.AtVersion.make({ version: stored.version });

          const sealed =
            row === null
              ? { envelope, ct: null }
              : yield* SealedRow.seal({ space: notebook, id, ...row }, account, 0, key);

          return { space: notebook, id, base, ...sealed };
        }),
      { concurrency: 1 },
    );

    const clientId = `${persona}-tester`;

    const [client] = yield* sql<{ readonly last: number }>`
      select last_mutation_id::float8 as last from sync_client where id = ${clientId}
    `;

    const command = Command.Seal.make({
      mutationId: (client?.last ?? 0) + 1,
      at: yield* DateTime.now,
      writes,
      boxes: [],
      links: [],
    });

    const { outcomes } = yield* push.push(account, {
      clientId,
      syncEpoch: null,
      contract: Studienbuch.schema.contract,
      commands: [command],
    });

    expect(outcomes.map((outcome) => outcome._tag)).toEqual(["Applied"]);
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: demoKeySeed }))));

/** A tester's Kurswahl for this term, as the server runs `enrollment.set` for their device. */
const testerChooses = (persona: Demo.Persona, courses: ReadonlyArray<string>) =>
  Effect.flatMap(SyncWriter.Service, (writer) => {
    const { notebook, gradeLevel } = DemoSchool.personas[persona];

    return writer.write(
      notebook,
      Enrollment.set.writes,
      Enrollment.choose(
        {
          notebook,
          termId: Term.Id.make("1969-1"),
          gradeLevel,
          courseIds: courses.map((each) => Course.Id.make(each)),
        },
        Enrollment.open,
      ),
    );
  });

/** A grade a tester added. */
const testerGrade = {
  table: "Grade",
  json: '{"courseId":"ma-1","date":"1969-12-30","kind":"Oral","scale":"Points","termId":"1969-1","value":3}',
};

/** The notebook's opened rows and Kurswahlen, as the seed would write them today. */
const seedOf = (persona: Demo.Persona) =>
  Effect.gen(function* () {
    const { rows, choices } = yield* DemoNotebooks.content(persona, yield* DemoSchool.today);

    return {
      rows: rows
        .toSorted((a, b) => (a.id < b.id ? -1 : 1))
        .map((row) => `${row.table} ${row.json}`),
      kurswahlen: Object.fromEntries(choices.map((each) => [each.termId, each.courseIds])),
    };
  });

/** The notebook's opened rows and Kurswahlen, as a device holding the persona's key sees them. */
const notebookOf = (persona: Demo.Persona) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { account, notebook } = DemoSchool.personas[persona];

    const chosen = yield* sql<{ readonly term: string; readonly courses: ReadonlyArray<string> }>`
      select id as term, data->'courseIds' as courses from sync_row
      where space_id = ${notebook} and tbl = 'Enrollment' and data is not null order by id
    `;

    return {
      rows: yield* opened(account, notebook),
      kurswahlen: Object.fromEntries(chosen.map((each) => [each.term, each.courses])),
    };
  });

/** Every row of a space with its version and whether it is live, and the space's version. */
const versionsOf = (space: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return {
      space: yield* sql`select version::int as version from space where id = ${space}`,
      rows: yield* sql`
        select tbl, id, version::int as version, (data is not null or ct is not null) as live
        from sync_row where space_id = ${space} order by tbl, id
      `,
    };
  });

/** Forgets what the seed wrote for the personas, as on a database seeded before M6.6. */
const seededBefore = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`update demo_account set seeded_sha256 = null, seeded_on = null`,
);

describe.skipIf(Postgres18.socket === null)("Seed on PostgreSQL 18", () => {
  layer(seeding)((it) => {
    it.effect("a second seed that week writes only a new Stand, so nothing else moves", () =>
      Effect.gen(function* () {
        yield* seedWith(reviewPassword);
        const first = yield* state;
        yield* TestClock.adjust("1 hour");
        yield* seedWith(reviewPassword);
        const second = yield* state;

        const stand = (each: typeof first) => ({
          ...each,
          spaces: each.spaces.filter(({ kind }) => kind !== "school"),
          rows: each.rows.filter(({ tbl }) => tbl !== "ImportStatus"),
        });

        const school = (each: typeof first) =>
          each.spaces.find(({ kind }) => kind === "school")?.version;

        expect(stand(second)).toEqual(stand(first));
        expect(school(second)).toBe(Number(school(first)) + 1);
      }),
    );

    it.effect(
      "seals each notebook's profile, homework, grades, absences and Kurswahlen so the persona's key opens them",
      () =>
        Effect.gen(function* () {
          yield* seedWith({});
          const lena = yield* opened("demo-lena", "demo-lena");
          const tom = yield* opened("demo-tom", "demo-tom");
          const mia = yield* opened("demo-mia", "demo-mia");

          expect({
            lena: lena.filter((row) => row.startsWith("NotebookProfile")),
            tom: tom.filter((row) => row.startsWith("NotebookProfile")),
            // The TestClock starts on January 1, 1970.
            lenasMath: lena.filter((row) => row.startsWith("Homework") && row.includes("ma-1")),
            homework: [lena, tom].map(
              (rows) => rows.filter((row) => row.startsWith("Homework")).length,
            ),
            lenasDue: lena
              .filter((row) => row.startsWith("Homework"))
              .map((row) => /"dueOn":"([^"]+)"/.exec(row)?.[1] ?? "")
              .toSorted(),
            lenasKlausur: lena.filter((row) => row.includes("Stochastik")),
            miasZeugnisnoten: zeugnisnoten(mia),
            miasMathematik: mia.filter(
              (row) =>
                row.startsWith("Grade") && row.includes('"1968-1"') && row.includes('"ma-1"'),
            ),
            grades: [lena, tom, mia].map(
              (rows) => rows.filter((row) => row.startsWith("Grade")).length,
            ),
            tomsAbsence: tom.filter((row) => row.startsWith("Absence")),
            absences: [lena, tom, mia].map(
              (rows) => rows.filter((row) => row.startsWith("Absence")).length,
            ),
            lenasLastYear: lena
              .filter((row) => row.startsWith("Absence") && row.includes("de-10a"))
              .map((row) => /"termId":"([^"]+)"/.exec(row)?.[1]),
            lenasSigned: lena.filter((row) => row.includes('"follows"')).length,
            lenasExams: lena.flatMap((row) => /"exams":\[[^\]]*\]/.exec(row)?.[0] ?? []),
            histories: [lena, tom].map((rows) =>
              rows.filter((row) => row.startsWith("CourseHistory")),
            ),
            // Tom and Mia are in the Qualifikationsphase, so both have Prüfungsfächer.
            exams: [lena, tom, mia].map((rows) =>
              rows.filter((row) => row.startsWith("ExamSubjects")),
            ),
          }).toEqual({
            lena: ['NotebookProfile {"displayName":"Lena"}'],
            tom: ['NotebookProfile {"displayName":"Tom"}'],
            lenasMath: [
              'Homework {"courseId":"ma-1","dueOn":"1970-01-02","title":"Aufgaben S. 112, Nr. 3 bis 7"}',
            ],
            homework: [6, 6],
            // School days after Thursday's seed, without the Ferien from Wednesday to Friday of
            // the week after.
            lenasDue: [
              "1969-12-31",
              "1970-01-02",
              "1970-01-05",
              "1970-01-06",
              "1970-01-13",
              "1970-01-15",
            ],
            // In the term that holds the seed's day, 60 days before it.
            lenasKlausur: [
              'Grade {"courseId":"ma-1","date":"1969-11-02","kind":"Written","note":"Stochastik","scale":"Points","termId":"1969-1","value":12}',
            ],
            // Mia's Jahrgang 12 adds a Klausur, an oral grade and a Zeugnisnote per course.
            grades: [14, 14, 81],
            miasZeugnisnoten: { "1968-1": 11, "1968-2": 11 },
            // A Klausur in the seventh week of 12/1, an oral grade in its eleventh and the
            // Zeugnisnote on a Friday three weeks before it ended.
            miasMathematik: [
              'Grade {"courseId":"ma-1","date":"1968-10-10","kind":"Oral","scale":"Points","termId":"1968-1","value":11}',
              'Grade {"courseId":"ma-1","date":"1969-01-10","endOfTerm":true,"kind":"Overall","scale":"Points","termId":"1968-1","value":10}',
              'Grade {"courseId":"ma-1","date":"1968-09-10","kind":"Written","scale":"Points","termId":"1968-1","value":9}',
            ],
            // The Wednesday of the school week before the seed's Thursday.
            tomsAbsence: [
              'Absence {"courses":[{"courseId":"de-1","lessons":["1969-12-24"]},{"courseId":"ma-1","lessons":["1969-12-24"]}],"days":{"end":"1969-12-24","start":"1969-12-24"},"partDays":["1969-12-24"],"reason":"Arzttermin","termId":"1969-1"}',
            ],
            absences: [4, 1, 0],
            // In Jahrgang 10, so the class teacher is the one who still has to sign.
            lenasLastYear: ["1968-2"],
            // A parent signed two of Lena's absences: all their courses' teachers followed for one, and
            // one teacher for the other. The first missed Friday's Klausur.
            lenasSigned: 2,
            lenasExams: [
              '"exams":[{"courseId":"ma-1","date":"1969-12-19","kind":"Klausur","settled":false}]',
            ],
            // Last school year, Lena was in 10a and Tom in Jahrgang 11.
            histories: [
              [
                'CourseHistory {"enrollments":[{"classId":"1968-10a","courseIds":["de-10a","ku-10","ma-10"],"gradeLevel":10,"termId":"1968-1"},{"classId":"1968-10a","courseIds":["de-10a","ku-10","ma-10"],"gradeLevel":10,"termId":"1968-2"},{"courseIds":["bi-1","de-1","en-1","ge-1","ku-1","ma-1","sp-1"],"gradeLevel":11,"termId":"1969-1"}]}',
              ],
              [
                'CourseHistory {"enrollments":[{"courseIds":["ch-1","de-1","en-1","ge-1","ma-1","mu-1","ph-1","pw-1","sf-1","sp-1","wn-1"],"gradeLevel":11,"termId":"1968-1"},{"courseIds":["ch-1","de-1","en-1","ge-1","ma-1","mu-1","ph-1","pw-1","sf-1","sp-1","wn-1"],"gradeLevel":11,"termId":"1968-2"},{"courseIds":["ch-1","de-1","en-1","ge-1","ma-1","mu-1","ph-1","pw-1","sf-1","sp-1","wn-1"],"gradeLevel":12,"termId":"1969-1"}]}',
              ],
            ],
            exams: [
              [],
              ['ExamSubjects {"p1":"ma","p2":"ch","p3":"en","p4":"pw","p5":"de"}'],
              ['ExamSubjects {"p1":"ma","p2":"bi","p3":"en","p4":"ge","p5":"de"}'],
            ],
          });
        }),
    );

    it.effect("publishes the lessons of the 28 days a school keeps, up to the week it shows", () =>
      Effect.gen(function* () {
        const lessons = Effect.gen(function* () {
          yield* seedWith({});

          const sql = yield* SqlClient.SqlClient;

          // A removed lesson stays as a row without data.
          const rows = yield* sql<{ readonly id: string }>`
            select id from sync_row where tbl = 'Lesson' and data is not null
          `;

          const days = rows.map(({ id }) => id.slice(-12, -2));

          const sorted = days.toSorted();

          return { days: new Set(days).size, from: sorted[0], to: sorted.at(-1), all: days.length };
        });

        const thursday = yield* lessons;
        yield* TestClock.adjust("2 days");

        // 32 lessons a week, and on a weekend up to the next week, which Meine Woche shows then.
        expect({ thursday, saturday: yield* lessons }).toEqual({
          thursday: { days: 22, from: "1969-12-04", to: "1970-01-02", all: 141 },
          saturday: { days: 25, from: "1969-12-08", to: "1970-01-09", all: 160 },
        });
      }),
    );

    it.effect("publishes each persona's generation 0, derived from its own root key", () =>
      Effect.gen(function* () {
        yield* seedWith({});

        expect({
          accounts: (yield* state).keys.map((row) => [row["account"], row["generation"]]),
          lena: yield* published("demo-lena"),
          tom: yield* published("demo-tom"),
          mia: yield* published("demo-mia"),
        }).toEqual({
          accounts: [
            ["demo-lena", 0],
            ["demo-mia", 0],
            ["demo-tom", 0],
          ],
          lena: yield* derived("demo-lena"),
          tom: yield* derived("demo-tom"),
          mia: yield* derived("demo-mia"),
        });
      }),
    );
  });

  layer(seeding)((it) => {
    // The seed runs in `prepare`, whose process tells the serving one through Postgres.
    it.effect("a changed or removed DEMO_PASSWORD ends the personas' sessions and passkeys", () =>
      Effect.gen(function* () {
        const told = yield* Effect.forkChild(
          Stream.runCollect(Stream.take(yield* Sessions.listen, 2)),
          { startImmediately: true },
        );

        yield* seedWith(reviewPassword);
        yield* signInLena;
        yield* seedWith(reviewPassword);
        const unchanged = yield* lenasWaysIn;
        yield* seedWith({ DEMO_PASSWORD: "another password long enough" });
        const changed = yield* lenasWaysIn;
        yield* signInLena;
        yield* seedWith({});

        expect({
          unchanged,
          changed,
          removed: yield* lenasWaysIn,
          told: (yield* Fiber.join(told)).length,
        }).toEqual({
          unchanged: { sessions: 1, passkeys: 1, password: true },
          changed: { sessions: 0, passkeys: 0, password: true },
          removed: { sessions: 0, passkeys: 0, password: false },
          told: 2,
        });
      }),
    );
  });

  layer(seeding)((it) => {
    it.effect("refuses to seed without DEMO_KEY_SEED, which the personas' keys derive from", () =>
      Effect.gen(function* () {
        const refusal = yield* Effect.flip(
          Seed.run.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })))),
        );

        expect([refusal._tag, (yield* state).accounts]).toEqual(["ConfigError", []]);
      }),
    );
  });

  it.effect("seeds the demo school's code on preview servers only, and once", () =>
    Effect.gen(function* () {
      const codes = (environment: "preview" | "beta") =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* seedWith({});
          yield* seedWith({});

          const [row] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from access_code
          `;

          // As someone types it, with the letter O.
          const redeemed = yield* Effect.exit(AccessCodes.reserve("demo-0000-0000-0000"));

          return {
            count: row?.count,
            redeemed: redeemed._tag === "Success" ? redeemed.value.schoolName : "refused",
          };
        }).pipe(
          Effect.provide([
            SchoolTesting.database,
            DemoAccounts.seeding,
            CryptoSuite.layer,
            Layer.succeed(Deployment.Current, { revision: "test", environment }),
          ]),
        );

      expect({ preview: yield* codes("preview"), beta: yield* codes("beta") }).toEqual({
        preview: { count: 1, redeemed: "Demoschule am Wiesengrund" },
        beta: { count: 0, redeemed: "refused" },
      });
    }),
  );

  it.effect("in a second Halbjahr, the first one's choices and Zeugnisnoten are history too", () =>
    Effect.gen(function* () {
      // Monday, March 2, 1970, in the second half of 1969/70.
      yield* TestClock.adjust("60 days");

      const seeded = yield* Effect.gen(function* () {
        yield* seedWith({});

        return {
          mia: zeugnisnoten(yield* opened("demo-mia", "demo-mia")),
          tom: zeugnisnoten(yield* opened("demo-tom", "demo-tom")),
          lena: zeugnisnoten(yield* opened("demo-lena", "demo-lena")),
          enrollments: (yield* state).rows.flatMap(({ space, tbl, id }) =>
            tbl === "Enrollment" ? [`${String(space)} ${String(id)}`] : [],
          ),
        };
      }).pipe(Effect.provide(seeding));

      expect(seeded).toEqual({
        mia: { "1968-1": 11, "1968-2": 11, "1969-1": 11 },
        tom: { "1969-1": 11 },
        lena: {},
        enrollments: ["demo-lena", "demo-mia", "demo-tom"].flatMap((notebook) =>
          ["1968-1", "1968-2", "1969-1", "1969-2"].map((term) => `${notebook} ${term}`),
        ),
      });
    }),
  );

  it.effect("a refused part of a notebook's content leaves it to the next seed to seal whole", () =>
    Effect.gen(function* () {
      // Mia's 121 rows in March take two commands. Postgres refuses the second's first row.
      yield* TestClock.adjust("60 days");

      const refuseMore = Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.andThen(
          sql.unsafe(`
            create function demo_refuse() returns trigger language plpgsql as $$ begin
              if new.space_id = 'demo-mia' and new.tbl = ''
                and (select count(*) from sync_row where space_id = 'demo-mia' and tbl = '') >= 64
              then raise exception 'refused' using errcode = '22023'; end if;
              return new;
            end $$
          `),
          sql`create trigger demo_refuse before insert on sync_row for each row execute function demo_refuse()`,
        ),
      );

      const dropRefusal = Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`drop trigger demo_refuse on sync_row`,
      );

      const seeded = yield* Effect.gen(function* () {
        yield* refuseMore;
        const refused = yield* Effect.exit(seedWith({}));
        yield* dropRefusal;
        yield* seedWith({});
        const mia = yield* opened("demo-mia", "demo-mia");

        return {
          refused: refused._tag,
          rows: mia.length,
          history: mia.filter((row) => row.startsWith("CourseHistory")).length,
        };
      }).pipe(Effect.provide(seeding));

      expect(seeded).toEqual({ refused: "Failure", rows: 121, history: 1 });
    }),
  );

  it.effect("two seeds on fresh databases give the same ids", () =>
    Effect.gen(function* () {
      // Fresh databases publish the same key records at different times.
      const withoutTimes = Effect.map(state, ({ keys, ...rest }) => ({
        ...rest,
        keys: keys.map((key) => [key["account"], key["generation"], key["record"]]),
      }));

      const seeded = Effect.andThen(seedWith({}), withoutTimes).pipe(Effect.provide(seeding));

      const one = yield* seeded;

      expect({
        accounts: one.accounts,
        enrollments: one.rows.filter((row) => row["tbl"] === "Enrollment"),
      }).toEqual({
        accounts: [
          { id: "demo-lena", email: "lena@demo.studienbuch.app", persona: "lena" },
          { id: "demo-mia", email: "mia@demo.studienbuch.app", persona: "mia" },
          { id: "demo-tom", email: "tom@demo.studienbuch.app", persona: "tom" },
        ],
        // The TestClock starts on January 1, 1970, in the first half of 1969/70, after a
        // school year in Jahrgang 10. One write makes every Kurswahl, after the notebook and its
        // content. Mia's 88 sealed rows take two commands of at most 64, so hers comes one later.
        enrollments: [
          { space: "demo-lena", tbl: "Enrollment", id: "1968-1", version: 3 },
          { space: "demo-lena", tbl: "Enrollment", id: "1968-2", version: 3 },
          { space: "demo-lena", tbl: "Enrollment", id: "1969-1", version: 3 },
          { space: "demo-mia", tbl: "Enrollment", id: "1968-1", version: 4 },
          { space: "demo-mia", tbl: "Enrollment", id: "1968-2", version: 4 },
          { space: "demo-mia", tbl: "Enrollment", id: "1969-1", version: 4 },
          { space: "demo-tom", tbl: "Enrollment", id: "1968-1", version: 3 },
          { space: "demo-tom", tbl: "Enrollment", id: "1968-2", version: 3 },
          { space: "demo-tom", tbl: "Enrollment", id: "1969-1", version: 3 },
        ],
      });
      expect(yield* seeded).toEqual(one);
    }),
  );

  it.effect(
    "a database seeded before M6.6, as beta is, holds exactly the seed after the next one, and a device that pulled before converges on it",
    () =>
      Effect.gen(function* () {
        const seeded = yield* Effect.gen(function* () {
          yield* seedWith({});
          const sql = yield* SqlClient.SqlClient;
          const { rows } = yield* DemoNotebooks.content("mia", yield* DemoSchool.today);
          const homework = rows.find((row) => row.table === "Homework")?.id ?? "";

          // A tester renamed Mia, added a grade, deleted a homework entry and chose other courses.
          yield* asTester("mia", {
            "demo-mia": { table: "NotebookProfile", json: '{"displayName":"Mia K."}' },
            "a7d3c2b1-0000-4000-8000-000000000001": testerGrade,
            [homework]: null,
          });

          yield* testerChooses("mia", ["ch-1", "de-1", "en-1", "ma-1", "mu-1", "pw-1", "sp-1"]);
          const edited = yield* notebookOf("mia");

          // What Mia's phone holds once it synced the tester's changes.
          const phone = yield* SchoolTesting.pullOnce("demo-mia", []);
          yield* seededBefore;
          yield* TestClock.adjust("1 hour");
          yield* seedWith({});

          const cursors = phone.patches.map(({ space, to }) => ({ space, version: to }));
          const next = yield* SchoolTesting.pullOnce("demo-mia", cursors);
          const held = new Set<string>();

          for (const pulled of [phone, next]) {
            for (const { space, ops } of pulled.patches) {
              for (const op of ops) {
                if (space !== "demo-mia" || op.tbl !== "") continue;

                if (op.row._tag === "Deleted") held.delete(op.id);
                else held.add(op.id);
              }
            }
          }

          const live = yield* sql<{ readonly id: string }>`
            select id from sync_row where space_id = 'demo-mia' and tbl = '' and ct is not null
            order by id
          `;

          return {
            edited: {
              renamed: edited.rows.includes('NotebookProfile {"displayName":"Mia K."}'),
              rows: edited.rows.length - rows.length,
              biologie: edited.kurswahlen["1969-1"]?.includes("bi-1"),
            },
            after: yield* notebookOf("mia"),
            seed: yield* seedOf("mia"),
            phone: [...held].toSorted(),
            live: live.map((row) => row.id),
          };
        }).pipe(Effect.provide(following));

        // The tester's rows were there: one more grade, one homework entry fewer.
        expect(seeded.edited).toEqual({ renamed: true, rows: 0, biologie: false });
        expect(seeded.after).toEqual(seeded.seed);
        expect(seeded.phone).toEqual(seeded.live);
      }),
  );

  it.effect(
    "a seed that writes a persona otherwise writes that persona again, and leaves the others and their testers' rows",
    () =>
      Effect.gen(function* () {
        const seeded = yield* Effect.gen(function* () {
          yield* seedWith({});
          yield* asTester("lena", { "a7d3c2b1-0000-4000-8000-000000000002": testerGrade });
          yield* asTester("mia", { "a7d3c2b1-0000-4000-8000-000000000003": testerGrade });
          const lena = yield* versionsOf("demo-lena");
          const tom = yield* versionsOf("demo-tom");
          const lenasRows = (yield* notebookOf("lena")).rows;

          // As a seed with other content for Mia finds what the one before wrote.
          const sql = yield* SqlClient.SqlClient;
          yield* sql`update demo_account set seeded_sha256 = 'an earlier seed' where persona = 'mia'`;
          yield* TestClock.adjust("1 hour");
          const changed = yield* seedWith({});
          const after = yield* state;
          yield* TestClock.adjust("1 hour");
          const unchanged = yield* seedWith({});

          return {
            written: [changed.written, unchanged.written],
            mia: yield* notebookOf("mia"),
            seed: yield* seedOf("mia"),
            others: [lena, tom],
            othersAfter: [yield* versionsOf("demo-lena"), yield* versionsOf("demo-tom")],
            lenasRows: [lenasRows, (yield* notebookOf("lena")).rows],
            third: [after, yield* state].map((each) => ({
              ...each,
              spaces: each.spaces.filter(({ kind }) => kind !== "school"),
              rows: each.rows.filter(({ tbl }) => tbl !== "ImportStatus"),
            })),
          };
        }).pipe(Effect.provide(following));

        expect(seeded.written).toEqual([["mia"], []]);
        expect(seeded.mia).toEqual(seeded.seed);
        expect(seeded.othersAfter).toEqual(seeded.others);
        expect(seeded.lenasRows[0]).toContain(`Grade ${testerGrade.json}`);
        expect(seeded.lenasRows[1]).toEqual(seeded.lenasRows[0]);
        // Only a new Stand.
        expect(seeded.third[1]).toEqual(seeded.third[0]);
      }),
  );

  it.effect("the first seed of a new school week writes every persona again", () =>
    Effect.gen(function* () {
      const seeded = yield* Effect.gen(function* () {
        yield* seedWith({});
        yield* asTester("tom", { "a7d3c2b1-0000-4000-8000-000000000004": testerGrade });
        // Friday, still the seed's week.
        yield* TestClock.adjust("1 day");
        const friday = yield* seedWith({});
        const kept = (yield* notebookOf("tom")).rows.includes(`Grade ${testerGrade.json}`);
        // Saturday, when Meine Woche shows the week ahead.
        yield* TestClock.adjust("1 day");
        const saturday = yield* seedWith({});

        return {
          written: [friday.written, saturday.written],
          kept,
          tom: yield* notebookOf("tom"),
          seed: yield* seedOf("tom"),
        };
      }).pipe(Effect.provide(following));

      expect(seeded.written).toEqual([[], ["lena", "tom", "mia"]]);
      expect(seeded.kept).toBe(true);
      expect(seeded.tom).toEqual(seeded.seed);
    }),
  );

  it.effect("a term that begins within a school week writes every persona again", () =>
    Effect.gen(function* () {
      // Monday, January 31, 1972, the first Halbjahr's last day.
      yield* TestClock.adjust("760 days");

      const seeded = yield* Effect.gen(function* () {
        yield* seedWith({});
        // Tuesday, the second Halbjahr's first day.
        yield* TestClock.adjust("1 day");
        const tuesday = yield* seedWith({});
        yield* TestClock.adjust("1 hour");
        const again = yield* seedWith({});

        return {
          written: [tuesday.written, again.written],
          terms: [tuesday.term, again.term],
          mia: yield* notebookOf("mia"),
          seed: yield* seedOf("mia"),
        };
      }).pipe(Effect.provide(following));

      expect(seeded.written).toEqual([["lena", "tom", "mia"], []]);
      expect(seeded.terms).toEqual(["1971-2", "1971-2"]);
      expect(seeded.mia).toEqual(seeded.seed);
    }),
  );

  it.effect(
    "a student's one course of Mathematik, without Englisch, stays that way into the next school year",
    () =>
      Effect.gen(function* () {
        yield* seedWith({});
        yield* SchoolTesting.account("student");

        const { notebook } = yield* Access.admit(
          "student",
          DemoSchool.id,
          Option.some({
            termId: Term.Id.make("1969-1"),
            gradeLevel: 11,
            courseIds: [Course.Id.make("ma-3")],
          }),
        );

        const sql = yield* SqlClient.SqlClient;

        const chosen = Effect.map(
          sql<{ readonly courses: ReadonlyArray<string> }>`
          select data->'courseIds' as courses from sync_row
          where space_id = ${notebook} and tbl = 'Enrollment'
        `,
          (rows) => rows.map(({ courses }) => courses),
        );

        const before = yield* chosen;
        // September 1970, when last school year's offerings are published anew.
        yield* TestClock.adjust("250 days");
        yield* seedWith({});

        const courses = ["de-1", "ge-1", "ma-3", "ph-1", "pw-1", "sf-1", "sp-1", "wn-1"];
        expect({ before, after: yield* chosen }).toEqual({ before: [courses], after: [courses] });
      }).pipe(Effect.provide(following)),
  );

  it.effect("never writes a notebook that isn't a persona's, at the demo school either", () =>
    Effect.gen(function* () {
      const seeded = yield* Effect.gen(function* () {
        yield* seedWith({});
        yield* SchoolTesting.account("student");

        const { notebook } = yield* Access.admit(
          "student",
          DemoSchool.id,
          Option.some(DemoSchool.choice(DemoSchool.personas.lena, Term.Id.make("1969-1"))),
        );

        const before = yield* versionsOf(notebook);
        yield* seededBefore;
        const reset = yield* seedWith({});

        return { written: reset.written, before, after: yield* versionsOf(notebook) };
      }).pipe(Effect.provide(following));

      expect(seeded.written).toEqual(["lena", "tom", "mia"]);
      expect(seeded.before.rows).toHaveLength(2);
      expect(seeded.after).toEqual(seeded.before);
    }),
  );
});
