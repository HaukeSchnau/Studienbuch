import { describe, expect, it, layer } from "@effect/vitest";
import { AccountKey, CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Deployment } from "../infra/config/Deployment.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { DemoAccounts } from "./DemoAccounts.ts";
import { DemoKeys } from "./DemoKeys.ts";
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

/**
 * The persona's notebook as a device holding its root key opens it: the box's key, then every
 * sealed row, as `<table> <JSON>`.
 */
const opened = (account: string, notebook: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { keys, record } = yield* DemoKeys.chain(account);

    const [box] = yield* sql<{ readonly data: unknown }>`
      select data from sync_row where space_id = ${notebook} and tbl = '_key'
    `;

    const [epoch] = yield* SpaceKey.openBox(yield* decodeBox(box?.data), notebook, keys, record);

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
          const key = epoch?.key ?? Redacted.make(new Uint8Array(32));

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
              'Absence {"courses":[{"courseId":"de-1","lessons":["1969-12-24"]},{"courseId":"ma-1","lessons":["1969-12-24"]}],"days":{"end":"1969-12-24","start":"1969-12-24"},"reason":"Arzttermin","termId":"1969-1"}',
            ],
            absences: [2, 1, 0],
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

        // 23 lessons a week, and on a weekend up to the next week, which Meine Woche shows then.
        expect({ thursday, saturday: yield* lessons }).toEqual({
          thursday: { days: 22, from: "1969-12-04", to: "1970-01-02", all: 101 },
          saturday: { days: 25, from: "1969-12-08", to: "1970-01-09", all: 115 },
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
    it.effect("a changed or removed DEMO_PASSWORD ends the personas' sessions and passkeys", () =>
      Effect.gen(function* () {
        yield* seedWith(reviewPassword);
        yield* signInLena;
        yield* seedWith(reviewPassword);
        const unchanged = yield* lenasWaysIn;
        yield* seedWith({ DEMO_PASSWORD: "another password long enough" });
        const changed = yield* lenasWaysIn;
        yield* signInLena;
        yield* seedWith({});

        expect({ unchanged, changed, removed: yield* lenasWaysIn }).toEqual({
          unchanged: { sessions: 1, passkeys: 1, password: true },
          changed: { sessions: 0, passkeys: 0, password: true },
          removed: { sessions: 0, passkeys: 0, password: false },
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
      // Mia's 81 rows in March take two commands. Postgres refuses the second's first row.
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
        // school year in Jahrgang 10.
        enrollments: [
          { space: "demo-lena", tbl: "Enrollment", id: "1968-1", version: 3 },
          { space: "demo-lena", tbl: "Enrollment", id: "1968-2", version: 4 },
          { space: "demo-lena", tbl: "Enrollment", id: "1969-1", version: 2 },
          { space: "demo-mia", tbl: "Enrollment", id: "1968-1", version: 3 },
          { space: "demo-mia", tbl: "Enrollment", id: "1968-2", version: 4 },
          { space: "demo-mia", tbl: "Enrollment", id: "1969-1", version: 2 },
          { space: "demo-tom", tbl: "Enrollment", id: "1968-1", version: 3 },
          { space: "demo-tom", tbl: "Enrollment", id: "1968-2", version: 4 },
          { space: "demo-tom", tbl: "Enrollment", id: "1969-1", version: 2 },
        ],
      });
      expect(yield* seeded).toEqual(one);
    }),
  );
});
