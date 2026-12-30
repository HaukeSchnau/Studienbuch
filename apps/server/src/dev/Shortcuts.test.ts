import { describe, expect, layer } from "@effect/vitest";
import { Dev } from "@stu/api/Dev";
import { School } from "@stu/core";
import type { System } from "@stu/api/System";
import { Ports } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Deployment } from "../infra/config/Deployment.ts";
import { Lockouts } from "../auth/Lockouts.ts";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { Schools } from "../school/Schools.ts";
import { Shortcuts } from "./Shortcuts.ts";

/** Sessions by bearer token, where the token is the account's id. */
const sessions = Layer.succeed(
  Ports.SessionResolver,
  Ports.SessionResolver.of({
    resolve: (headers) =>
      Effect.succeed(
        Option.map(Headers.get(headers, "authorization"), (token) => ({
          accountId: token.replace("Bearer ", ""),
          sessionId: token,
          expiresAt: DateTime.makeUnsafe(0),
        })),
      ),
    revoked: Stream.never,
  }),
);

/** A client of the `Dev` group as a server in `environment` answers it. */
const client = (environment: System.Environment) =>
  RpcTest.makeClient(Dev.Rpcs).pipe(
    Effect.provide(
      Shortcuts.handlers.pipe(
        Layer.provide([
          Layer.succeed(Deployment.Current, { revision: "test", environment }),
          sessions,
        ]),
      ),
    ),
  );

const signedIn = (account: string) => ({ headers: { authorization: `Bearer ${account}` } });

/** The enrollment rows of the account's notebooks, as `<term> <courses>`. */
const enrollments = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly line: string }>`
      select r.data ->> 'termId' || ' ' || (r.data -> 'courseIds')::text as line
      from sync_row r join school_access a on a.notebook_id = r.space_id
      where a.account_id = ${account} and r.tbl = 'Enrollment'
    `,
  ).pipe(Effect.map((rows) => rows.map((row) => row.line)));

describe.skipIf(Postgres18.socket === null)("Dev on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect.each([
      { environment: "beta", account: "lena", refusal: "Dev.Unavailable" },
      { environment: "production", account: "lena", refusal: "Dev.Unavailable" },
      { environment: "development", account: undefined, refusal: "Dev.SignedOut" },
      { environment: "preview", account: undefined, refusal: "Dev.SignedOut" },
    ] as const)(
      "$environment refuses $account with $refusal",
      ({ environment, account, refusal }) =>
        Effect.gen(function* () {
          const dev = yield* client(environment);
          const options = account === undefined ? {} : signedIn(account);
          const school = { school: "dev-any" };

          const refusals = yield* Effect.all(
            [
              Effect.flip(dev["Dev.createSchool"]({ lessons: false }, options)),
              Effect.flip(dev["Dev.admit"](school, options)),
              Effect.flip(dev["Dev.lock"](undefined, options)),
              Effect.flip(dev["Dev.unlock"]({ account: "lena" }, options)),
              Effect.flip(dev["Dev.recordExit"](school, options)),
              Effect.flip(dev["Dev.cancelExit"](school, options)),
              Effect.flip(dev["Dev.deleteSchool"](school, options)),
              Effect.flip(dev["Dev.lastMail"]({ to: "lena@example.org" }, options)),
            ],
            { concurrency: 1 },
          );

          expect(refusals.map((error) => error._tag)).toEqual(Array(8).fill(refusal));
        }).pipe(Effect.scoped),
    );

    it.effect("answers the newest mail to an address, and none for another's", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const dev = yield* client("preview");

        yield* sql`
          insert into captured_mail ("to", subject, text, sent_at) values
            ('ida@example.org', 'older', '', now() - interval '1 minute'),
            ('ida@example.org', 'newest', '', now()),
            ('ole@example.org', 'not hers', '', now() + interval '1 minute')
        `;

        const lastTo = (to: string) => dev["Dev.lastMail"]({ to }, signedIn("lena"));

        expect([
          (yield* lastTo("Ida@example.org")).subject,
          (yield* Effect.flip(lastTo("nobody@example.org")))._tag,
        ]).toEqual(["newest", "Dev.NoMail"]);
      }).pipe(Effect.scoped),
    );

    it.effect("a dev school admits the caller once, with every course it offers today", () =>
      Effect.gen(function* () {
        yield* SchoolTesting.account("mia");
        const dev = yield* client("preview");
        const school = yield* dev["Dev.createSchool"]({ lessons: false }, signedIn("mia"));
        const first = yield* dev["Dev.admit"]({ school: school.id }, signedIn("mia"));
        const again = yield* dev["Dev.admit"]({ school: school.id }, signedIn("mia"));
        const second = yield* dev["Dev.createSchool"]({ lessons: false }, signedIn("mia"));

        const refused = yield* Effect.flip(
          dev["Dev.admit"]({ school: second.id }, signedIn("mia")),
        );

        const id = School.Id.make(school.id);

        const courses = yield* Effect.forEach(
          school.courseIds,
          (course) =>
            Effect.map(Schools.courseSpace(id, course), (space) => `course ${space} reader`),
          { concurrency: 1 },
        );

        expect({
          school,
          redeemed: (yield* AccessCodes.reserve(school.code)).schoolName,
          again,
          refused: refused._tag,
          enrollments: yield* enrollments("mia"),
          memberships: yield* SchoolTesting.memberships("mia"),
        }).toEqual({
          // The TestClock starts on January 1, 1970, in the first half of 1969/70.
          school: {
            id: school.id,
            termId: "1969-1",
            courseIds: ["ma-1", "de-1", "en-1"],
            code: school.code,
          },
          redeemed: `Schule ${school.id.slice("dev-".length)}`,
          again: first,
          refused: "Dev.OtherSchool",
          enrollments: ['1969-1 ["de-1", "en-1", "ma-1"]'],
          memberships: [
            ...courses.toSorted(),
            `notebook ${first.notebook} owner`,
            `school ${school.id} reader`,
          ],
        });
      }).pipe(Effect.scoped),
    );

    it.effect("a dev admission during a publish waits for it before it holds the account", () =>
      Effect.gen(function* () {
        yield* SchoolTesting.account("noah");
        const dev = yield* client("development");
        const school = yield* dev["Dev.createSchool"]({ lessons: false }, signedIn("noah"));

        const raced = yield* SchoolTesting.pushDuringPublish(
          School.Id.make(school.id),
          "noah",
          dev["Dev.admit"]({ school: school.id }, signedIn("noah")),
        );

        expect({
          pushed: raced.pushed,
          memberships: (yield* SchoolTesting.memberships("noah")).filter((line) =>
            line.startsWith("notebook"),
          ),
        }).toEqual({
          pushed: "Success",
          memberships: [`notebook ${raced.admitted.notebook} owner`],
        });
      }).pipe(Effect.scoped),
    );

    it.effect(
      "a dev lock locks the caller but no persona, and a dev unlock ends only a dev lock, for one way only if the account has it",
      () =>
        Effect.gen(function* () {
          yield* SchoolTesting.account("ida");
          yield* SchoolTesting.account("ole");
          yield* SchoolTesting.account("demo-tom");
          const sql = yield* SqlClient.SqlClient;
          yield* sql`insert into demo_account (account_id, persona) values ('demo-tom', 'tom')`;
          const dev = yield* client("development");

          const unlock = (only?: "card" | "password") =>
            dev["Dev.unlock"]({ account: "ida", only }, signedIn("ole")).pipe(
              Effect.as("unlocked"),
              Effect.catch((error) => Effect.succeed(error._tag)),
            );

          const reason = Effect.map(
            Lockouts.find("ida"),
            Option.map((lock) => lock.reason),
          );

          const persona = yield* Effect.flip(dev["Dev.lock"](undefined, signedIn("demo-tom")));
          const unlocked = yield* unlock();
          const locked = yield* dev["Dev.lock"](undefined, signedIn("ida"));
          const byWay = [yield* unlock("password"), yield* unlock("card")];
          const kept = yield* reason;
          const plain = yield* unlock();
          const after = yield* reason;
          yield* Lockouts.add("ida", "inc-1");
          const operators = yield* unlock();

          expect({ persona, unlocked, locked, byWay, kept, plain, after, operators }).toEqual({
            persona: Dev.Persona.make(),
            unlocked: "Dev.NotLocked",
            locked: Dev.Locked.make({ account: "ida" }),
            // A bare account has neither a password nor a Notfallkarte.
            byWay: ["Dev.NotItsWay", "Dev.NotItsWay"],
            kept: Option.some("Dev"),
            plain: "unlocked",
            after: Option.none(),
            operators: "Dev.NotLocked",
          });
        }).pipe(Effect.scoped),
    );

    it.effect(
      "a dev school's exit is recorded due today and cancelled, the school deleted with or without one on record, and no other school's",
      () =>
        Effect.gen(function* () {
          yield* SchoolTesting.account("pia");
          const dev = yield* client("preview");
          const school = yield* dev["Dev.createSchool"]({ lessons: false }, signedIn("pia"));
          const id = School.Id.make(school.id);

          const call = (
            rpc: "Dev.recordExit" | "Dev.cancelExit" | "Dev.deleteSchool",
            on: string,
          ) =>
            dev[rpc]({ school: on }, signedIn("pia")).pipe(
              Effect.as("ok"),
              Effect.catch((error) => Effect.succeed(error._tag)),
            );

          const exit = Effect.map(
            SchoolExit.recordOf(id),
            Option.map((it) => ({ endsOn: it.endsOn, deletedAt: it.deletedAt !== null })),
          );

          const others = [
            yield* call("Dev.recordExit", DemoSchool.id),
            yield* call("Dev.deleteSchool", "dev-unknown"),
          ];

          yield* call("Dev.recordExit", school.id);
          const recorded = yield* exit;
          yield* call("Dev.cancelExit", school.id);
          const cancelled = yield* exit;
          const deleted = yield* call("Dev.deleteSchool", school.id);
          const gone = yield* exit;
          const again = yield* call("Dev.deleteSchool", school.id);

          expect({ others, recorded, cancelled, deleted, gone, again }).toEqual({
            others: ["Dev.UnknownSchool", "Dev.UnknownSchool"],
            // The TestClock's day.
            recorded: Option.some({ endsOn: "1970-01-01", deletedAt: false }),
            cancelled: Option.none(),
            deleted: "ok",
            gone: Option.some({ endsOn: "1970-01-01", deletedAt: true }),
            again: "Dev.UnknownSchool",
          });
        }).pipe(Effect.scoped),
    );
  });
});
