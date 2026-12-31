import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, layer } from "@effect/vitest";
import { Accounts } from "@stu/api/Accounts";
import { CivilTime, DateText, Inactivity } from "@stu/core";
import { Ports } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { Auth } from "../auth/Auth.ts";
import { Lockouts } from "../auth/Lockouts.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Seed } from "../demo/Seed.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { InactiveAccounts } from "./InactiveAccounts.ts";
import { KeyStore } from "../keys/KeyStore.ts";

/** A date written out, such as "2026-07-10", as the sweep reads it at noon that day. */
const day = (iso: string) => Inactivity.dateAt(Date.parse(`${iso}T12:00:00Z`));

const standing = (fields: {
  readonly activeOn: string;
  readonly warnedFor?: string;
  readonly refusedFor?: string;
  readonly email?: string;
  readonly lock?: InactiveAccounts.Standing["lock"];
  readonly unlockedOn?: string;
}): InactiveAccounts.Standing => ({
  account: "someone",
  activeOn: day(fields.activeOn),
  warnedFor: Option.map(Option.fromNullishOr(fields.warnedFor), day),
  refusedFor: Option.map(Option.fromNullishOr(fields.refusedFor), day),
  email: Option.fromNullishOr(fields.email),
  lock: fields.lock ?? "none",
  unlockedOn: Option.map(Option.fromNullishOr(fields.unlockedOn), day),
});

/** The step on `today` as text: "Wait", "Delete", or "Warn for <deletion day>". */
const stepOn = (of: InactiveAccounts.Standing, today: string) => {
  const next = InactiveAccounts.step(of, day(today));

  return next._tag === "Warn" ? `Warn for ${CivilTime.format(next.deletion)}` : next._tag;
};

describe("InactiveAccounts.step", () => {
  it("deletes an account without an address on the day 13 months after its last day", () => {
    const quiet = standing({ activeOn: "2025-12-03" });

    expect(
      ["2026-12-03", "2027-01-02", "2027-01-03", "2027-02-01"].map((today) => stepOn(quiet, today)),
    ).toEqual(["Wait", "Wait", "Delete", "Delete"]);
  });

  it("mails an address 30 days ahead, and deletes on the day the mail named", () => {
    const address = { activeOn: "2025-12-03", email: "tom@example.org" };
    const mailed = standing({ ...address, warnedFor: "2027-01-03" });
    const refused = standing({ ...address, refusedFor: "2027-01-03" });

    expect({
      before: stepOn(standing(address), "2026-12-03"),
      warningDay: stepOn(standing(address), "2026-12-04"),
      // The sweep missed its days: the mail still gives 30 of them.
      late: stepOn(standing(address), "2027-01-10"),
      mailed: ["2026-12-05", "2027-01-02", "2027-01-03"].map((today) => stepOn(mailed, today)),
      mailedLate: stepOn(standing({ ...address, warnedFor: "2027-02-09" }), "2027-01-10"),
      // Its address took no mail: the mail goes again daily and still gives 30 days if a server
      // takes it, and otherwise the day stays.
      refused: ["2026-12-05", "2027-01-02", "2027-01-03"].map((today) => stepOn(refused, today)),
    }).toEqual({
      before: "Wait",
      warningDay: "Warn for 2027-01-03",
      late: "Warn for 2027-02-09",
      mailed: ["Wait", "Wait", "Delete"],
      mailedLate: "Wait",
      refused: ["Warn for 2027-01-04", "Warn for 2027-02-01", "Delete"],
    });
  });

  it("forgets a mail once the account was used after it", () => {
    // Warned for 3 January 2027, then signed in on 20 December 2026.
    const back = standing({
      activeOn: "2026-12-20",
      warnedFor: "2027-01-03",
      email: "tom@example.org",
    });

    // Its old day passes, and the mail for its new one goes 30 days before that.
    expect(["2027-01-03", "2027-12-20", "2027-12-21"].map((today) => stepOn(back, today))).toEqual([
      "Wait",
      "Wait",
      "Warn for 2028-01-20",
    ]);
  });

  it("holds a locked account past its day, and gives it 30 days from an unlock", () => {
    // Due on 3 January 2027, and unlocked on 1 February.
    const quiet = { activeOn: "2025-12-03" };

    const unlocked = (lock: InactiveAccounts.Standing["lock"]) =>
      standing({ ...quiet, lock, unlockedOn: "2027-02-01" });

    const mailed = { ...quiet, email: "tom@example.org", warnedFor: "2027-01-03" };

    expect({
      locked: ["2027-01-03", "2028-06-01"].map((today) =>
        stepOn(standing({ ...quiet, lock: "full" }), today),
      ),
      unlocked: ["2027-03-02", "2027-03-03"].map((today) => stepOn(unlocked("none"), today)),
      // `unlock --only` lets the student sign in again, so it counts as an unlock.
      oneWay: ["2027-03-02", "2027-03-03"].map((today) => stepOn(unlocked("one way"), today)),
      // An unlock more than 30 days before the day leaves it.
      early: ["2027-01-02", "2027-01-03"].map((today) =>
        stepOn(standing({ ...quiet, unlockedOn: "2026-11-01" }), today),
      ),
      // A lock that holds the deletion sends no mail naming a day; one that admits a way in does.
      warningDay: (["full", "one way"] as const).map((lock) =>
        stepOn(standing({ ...quiet, email: "tom@example.org", lock }), "2026-12-04"),
      ),
      // The mail named a day the lock held past: a new one names the day after the unlock.
      mailedLocked: stepOn(standing({ ...mailed, lock: "full" }), "2027-01-03"),
      mailedUnlocked: ["2027-02-01", "2027-02-02"].map((today) =>
        stepOn(standing({ ...mailed, unlockedOn: "2027-02-01" }), today),
      ),
      renamed: stepOn(
        standing({ ...mailed, warnedFor: "2027-03-03", unlockedOn: "2027-02-01" }),
        "2027-03-03",
      ),
    }).toEqual({
      locked: ["Wait", "Wait"],
      unlocked: ["Wait", "Delete"],
      oneWay: ["Wait", "Delete"],
      early: ["Wait", "Delete"],
      warningDay: ["Wait", "Warn for 2027-01-03"],
      mailedLocked: "Wait",
      mailedUnlocked: ["Warn for 2027-03-03", "Warn for 2027-03-04"],
      renamed: "Delete",
    });
  });
});

/** Every mail the mail server took, and how it fails for an address, by address. */
class Outbox extends Context.Service<
  Outbox,
  {
    readonly sent: Queue.Queue<Mail.Message>;
    readonly failing: Ref.Ref<ReadonlyMap<string, Mail.SendFailed>>;
  }
>()("@stu/server/account/InactiveAccounts.test/Outbox") {}

const outbox = Layer.effect(Mail.Service)(
  Effect.map(Outbox, ({ sent, failing }) =>
    Mail.Service.of({
      send: (message) =>
        Effect.flatMap(Ref.get(failing), (failures) =>
          Option.match(Option.fromNullishOr(failures.get(message.to)), {
            onNone: () => Queue.offer(sent, message),
            onSome: Effect.fail,
          }),
        ),
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.effect(Outbox)(
      Effect.all(
        {
          sent: Queue.unbounded<Mail.Message>(),
          failing: Ref.make<ReadonlyMap<string, Mail.SendFailed>>(new Map()),
        },
        { concurrency: 1 },
      ),
    ),
  ),
);

const publicUrl = "http://localhost:3000";

const password = "a review password long enough";

/** Better Auth's route, its session resolver and the seed's personas, as a development server. */
const server = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
    const socket = encodeURIComponent(Postgres18.socket ?? "");

    const env = {
      STUDIENBUCH_ENVIRONMENT: "development",
      DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${socket}`,
      PUBLIC_URL: publicUrl,
      AUTH_SECRET: "a test secret that is long enough for Better Auth",
      PASSKEY_RP_ID: "localhost",
      MAIL_URL: "capture:",
      MAIL_FROM: "Studienbuch <studienbuch@localhost>",
      DEMO_KEY_SEED: "a demo key seed that is long enough for the tests",
      DEMO_PASSWORD: password,
    };

    yield* Seed.run.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
      Effect.provideService(Deployment.Current, { revision: "test", environment: "development" }),
    );

    return HttpRouter.serve(Auth.route, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provideMerge(HttpServerTesting.layer),
      Layer.provideMerge(Auth.layer({ keys: KeyStore.authSteps })),
      Layer.provideMerge(outbox),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(Deployment.layer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  }),
).pipe(
  Layer.provide([DatabaseTesting.prepared, DemoAccounts.seeding]),
  Layer.provideMerge(NodeServices.layer),
);

const bearer = (token: string) => Headers.fromInput({ authorization: `Bearer ${token}` });

const activeOn = (account: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql<{ readonly activeOn: string }>`
        select active_on::text as "activeOn" from account_activity where account_id = ${account}
      `,
      ([row]) => row?.activeOn,
    ),
  );

const exists = (account: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(sql`select 1 from auth_user where id = ${account}`, (rows) => rows.length === 1),
  );

describe.skipIf(Postgres18.socket === null)("Inactive accounts on PostgreSQL 18", () => {
  // The live clock: a sign-in and a sync note the real day.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect("a sign-in or a sync before the day keeps the account, and on the day it goes", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const resolver = yield* Ports.SessionResolver;

        const today = (yield* DateTime.now).pipe(
          DateTime.toEpochMillis,
          Inactivity.dateAt,
          CivilTime.format,
        );

        const lastSeen = (date: string) => sql`
          insert into account_activity (account_id, active_on) values ('demo-lena', ${date}::date)
          on conflict (account_id) do update set active_on = excluded.active_on
        `;

        // Lena as a student whose last day was 10 June 2025, so she goes on 10 July 2026.
        yield* sql`delete from demo_account where account_id = 'demo-lena'`;
        yield* lastSeen("2025-06-10");

        // She signs in with her password, as a device does.
        const response = yield* (yield* HttpClient.HttpClient).execute(
          HttpClientRequest.post(`${Accounts.path}/sign-in/email`, {
            headers: { origin: publicUrl },
          }).pipe(
            HttpClientRequest.bodyJsonUnsafe({ email: "lena@demo.studienbuch.app", password }),
          ),
        );

        const token = Headers.get(response.headers, "set-auth-token").pipe(
          Option.getOrElse(() => ""),
        );

        const signedIn = yield* activeOn("demo-lena");

        // Only her devices warn her from here on.
        yield* sql`update auth_user set "emailVerified" = false where id = 'demo-lena'`;

        // The sweep reads her session's day even before anything noted it, as under the lock of a
        // deletion that a sign-in beat.
        yield* lastSeen("2025-06-10");
        const heldSession = yield* InactiveAccounts.sweep(day("2026-07-10"));

        // A sync checks her session, as a connection does every few minutes, and notes today.
        yield* lastSeen("2025-06-10");
        yield* resolver.resolve(bearer(token));
        const synced = yield* activeOn("demo-lena");

        // She signs out everywhere, and no device comes back.
        yield* sql`delete from auth_session where "userId" = 'demo-lena'`;
        yield* lastSeen("2025-06-10");
        const dayBefore = yield* InactiveAccounts.sweep(day("2026-07-09"));
        const onTheDay = yield* InactiveAccounts.sweep(day("2026-07-10"));

        expect({
          token: token.length > 0,
          signedIn,
          heldSession,
          synced,
          dayBefore,
          onTheDay,
          gone: !(yield* exists("demo-lena")),
          activity: yield* activeOn("demo-lena"),
          school: (yield* sql`select 1 from space where id = 'demo-schule'`).length,
          // After a restore the 13 months are over just the same.
          listed: (yield* sql`select 1 from listed_deletion`).length,
        }).toEqual({
          token: true,
          signedIn: today,
          heldSession: { deleted: 0, warned: 0, failed: 0 },
          synced: today,
          dayBefore: { deleted: 0, warned: 0, failed: 0 },
          onTheDay: { deleted: 1, warned: 0, failed: 0 },
          gone: true,
          activity: undefined,
          school: 1,
          listed: 0,
        });
      }),
    );

    it.effect("mails a confirmed address once, 30 days before its day, and deletes then", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const mails = (yield* Outbox).sent;

        yield* sql`delete from demo_account where account_id = 'demo-tom'`;
        yield* sql`
          insert into account_activity (account_id, active_on) values ('demo-tom', '2025-06-10')
          on conflict (account_id) do update set active_on = excluded.active_on, warned_for = null
        `;

        const before = yield* InactiveAccounts.sweep(day("2026-06-09"));
        const warningDay = yield* InactiveAccounts.sweep(day("2026-06-10"));
        const mail = yield* Queue.take(mails);
        const nextDay = yield* InactiveAccounts.sweep(day("2026-06-11"));
        const dayBefore = yield* InactiveAccounts.sweep(day("2026-07-09"));
        const onTheDay = yield* InactiveAccounts.sweep(day("2026-07-10"));

        expect({
          before,
          warningDay,
          // The days it names, the last one and the deletion's.
          mail: {
            to: mail.to,
            days: [mail.text.includes("10. Juni 2025"), mail.subject.includes("10. Juli 2026")],
          },
          nextDay,
          dayBefore,
          onTheDay,
          more: yield* Queue.size(mails),
          gone: !(yield* exists("demo-tom")),
        }).toEqual({
          before: { deleted: 0, warned: 0, failed: 0 },
          warningDay: { deleted: 0, warned: 1, failed: 0 },
          mail: { to: "tom@demo.studienbuch.app", days: [true, true] },
          nextDay: { deleted: 0, warned: 0, failed: 0 },
          dayBefore: { deleted: 0, warned: 0, failed: 0 },
          onTheDay: { deleted: 1, warned: 0, failed: 0 },
          more: 0,
          gone: true,
        });
      }),
    );
  });
});

/** The sweep on `days` days from `first`, in turn, and what it did on all of them together. */
const sweepDaily = (first: string, days: number) =>
  Effect.reduce(
    Array.from({ length: days }, (_, offset) => CivilTime.addDays(day(first), offset)),
    () => ({ deleted: 0, warned: 0, failed: 0, days: 0 }),
    (total, today) =>
      Effect.map(InactiveAccounts.sweep(today), (counts) => ({
        deleted: total.deleted + counts.deleted,
        warned: total.warned + counts.warned,
        failed: total.failed + counts.failed,
        days: total.days + 1,
      })),
  );

describe.skipIf(Postgres18.socket === null)("A warning mail that fails every day", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "goes on the day it named if the server turns the address down, and waits while no mail can leave",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { sent, failing } = yield* Outbox;

          // Lena and Tom as students with addresses, last seen on 10 June 2025: due 10 July 2026.
          yield* sql`delete from demo_account where account_id in ('demo-lena', 'demo-tom')`;
          yield* sql`
            insert into account_activity (account_id, active_on)
            values ('demo-lena', '2025-06-10'), ('demo-tom', '2025-06-10')
            on conflict (account_id) do update set active_on = excluded.active_on
          `;

          // Tom's address takes no mail, and the server doesn't answer at all for Lena's.
          yield* Ref.set(
            failing,
            new Map([
              [
                "tom@demo.studienbuch.app",
                Mail.SendFailed.make({
                  code: "EENVELOPE",
                  responseCode: 550,
                  status: "5.1.1",
                  command: "RCPT TO",
                }),
              ],
              ["lena@demo.studienbuch.app", Mail.SendFailed.make({ code: "ECONNECTION" })],
            ]),
          );

          // Both fail on every day from their warning day; Tom goes on the day his first mail named.
          const untilTomsDay = yield* sweepDaily("2026-06-10", 30);
          const tomsDay = yield* InactiveAccounts.sweep(day("2026-07-10"));
          const tomGone = !(yield* exists("demo-tom"));

          // No mail leaves for Lena for two more months, and she stays.
          const lenaWaits = yield* sweepDaily("2026-07-11", 52);
          const lenaStays = yield* exists("demo-lena");

          // The server answers again: her mail gives her 30 days from then.
          yield* Ref.set(failing, new Map());
          const mailed = yield* InactiveAccounts.sweep(day("2026-09-01"));
          const mail = yield* Queue.take(sent);
          const quiet = yield* sweepDaily("2026-09-02", 29);
          const lenasDay = yield* InactiveAccounts.sweep(day("2026-10-01"));

          expect({
            untilTomsDay,
            tomsDay,
            tomGone,
            lenaWaits,
            lenaStays,
            mailed,
            mail: { to: mail.to, day: mail.subject.includes("1. Oktober 2026") },
            quiet,
            lenasDay,
            lenaGone: !(yield* exists("demo-lena")),
          }).toEqual({
            untilTomsDay: { deleted: 0, warned: 0, failed: 60, days: 30 },
            tomsDay: { deleted: 1, warned: 0, failed: 1 },
            tomGone: true,
            lenaWaits: { deleted: 0, warned: 0, failed: 52, days: 52 },
            lenaStays: true,
            mailed: { deleted: 0, warned: 1, failed: 0 },
            mail: { to: "lena@demo.studienbuch.app", day: true },
            quiet: { deleted: 0, warned: 0, failed: 0, days: 29 },
            lenasDay: { deleted: 1, warned: 0, failed: 0 },
            lenaGone: true,
          });
        }),
    );
  });
});

describe.skipIf(Postgres18.socket === null)("A locked account's warning mail", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "tells a student whose lock admits one way to ask their school, and a fully locked one nothing",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { sent } = yield* Outbox;
          const advice = "öffne Studienbuch vorher mit Internetverbindung";

          // Lena, Tom and Mia as students with addresses, last seen on 10 June 2025. Tom's lock admits
          // his password since long before, and Mia's refuses every way in, which holds her deletion.
          yield* sql`delete from demo_account where account_id in ('demo-lena', 'demo-tom', 'demo-mia')`;
          yield* sql`
          insert into account_activity (account_id, active_on)
          values ('demo-lena', '2025-06-10'), ('demo-tom', '2025-06-10'), ('demo-mia', '2025-06-10')
          on conflict (account_id) do update set active_on = excluded.active_on
        `;

          yield* Lockouts.add("demo-tom", "incident-1");
          yield* Lockouts.admitOnly("demo-tom", "password");
          yield* sql`delete from account_unlock where account_id = 'demo-tom'`;
          yield* Lockouts.add("demo-mia", "incident-1");

          const warningDay = yield* InactiveAccounts.sweep(day("2026-06-10"));
          const mails = [yield* Queue.take(sent), yield* Queue.take(sent)];
          const to = (address: string) => mails.find((mail) => mail.to === address)?.text ?? "";

          const text = {
            locked: to("tom@demo.studienbuch.app"),
            open: to("lena@demo.studienbuch.app"),
          };

          expect({
            warningDay,
            locked: {
              // The legal thread's wording, verbatim. A lift notes no activity, so the sign-in after it has the deletion's day too.
              paragraph: text.locked.includes(
                "Dein Konto ist derzeit gesperrt. Wenn du es behalten möchtest, wende dich an deine Schule. Sobald du dich wieder anmelden kannst, öffne Studienbuch vor dem 10. Juli 2026 mit Internetverbindung auf einem deiner Geräte und melde dich an. Dann bleibt alles, wie es ist.",
              ),
              advice: text.locked.includes(advice),
            },
            open: { lock: text.open.includes("gesperrt"), advice: text.open.includes(advice) },
            held: yield* Queue.size(sent),
          }).toEqual({
            warningDay: { deleted: 0, warned: 2, failed: 0 },
            locked: { paragraph: true, advice: false },
            open: { lock: false, advice: true },
            held: 0,
          });
        }),
    );
  });
});

/** The line of `accounts inactive` that counts the accounts going within 30 days. */
const goingSoon = Effect.map(InactiveAccounts.report(30), (lines) =>
  lines.find((line) => line.startsWith("deleted by"))?.replace(/^deleted by \S+ +/u, ""),
);

const unlocks = (account: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql`select 1 from account_unlock where account_id = ${account}`,
      (rows) => rows.length,
    ),
  );

// Every request with a session notes the day, so a check that waits for another one's commit hangs with
// it: on 25.12.2026 a stalled disk held one, and the next failed at the pool's lock limit.
describe.skipIf(Postgres18.socket === null)("A session check", () => {
  // The live clock: a check notes the real day.
  layer(server, { excludeTestServices: true })((it) => {
    const row = (account: string) =>
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`select from account_activity where account_id = ${account} for update`,
      );

    /** Whether `check` ended well while another connection held the row of `account`. */
    const passes = Effect.fnUntraced(function* <E extends { readonly _tag: string }, R>(
      account: string,
      check: Effect.Effect<void, E, R>,
    ) {
      const { release } = yield* DatabaseTesting.holding(row(account));
      const checked = yield* Effect.exit(check);
      yield* release;

      return DatabaseTesting.settled(Exit.asVoid(checked));
    });

    it.effect(
      "writes only an account's first of a day, or to forget an unlock, and waits for no other and no disk",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const stalled = yield* Layer.build(DatabaseTesting.stalled);

          const check = (account: string) =>
            Effect.provide(InactiveAccounts.seen(account), stalled);

          const today = yield* DateTime.now.pipe(
            Effect.map(DateTime.toEpochMillis),
            Effect.map(Inactivity.dateAt),
            Effect.map((day) => CivilTime.format(day)),
          );

          yield* check("demo-lena");
          const again = yield* passes("demo-lena", check("demo-lena"));

          const written = yield* sql.withTransaction(
            Effect.andThen(
              InactiveAccounts.seen("demo-lena"),
              sql<{
                readonly id: string | null;
              }>`select pg_current_xact_id_if_assigned()::text as id`,
            ),
          );

          yield* Lockouts.add("demo-lena", "incident-1");
          yield* Lockouts.unlock("demo-lena");
          const unlocked = yield* passes("demo-lena", check("demo-lena"));

          // The last day is long ago, and two devices come back at the same moment.
          yield* InactiveAccounts.seen("demo-tom");
          yield* sql`update account_activity set active_on = '2025-06-10' where account_id = 'demo-tom'`;

          const both = yield* DatabaseTesting.behind(
            row("demo-tom"),
            check("demo-tom"),
            check("demo-tom"),
          );

          expect({
            again,
            written: written[0]?.id,
            unlocked,
            unlocks: yield* unlocks("demo-lena"),
            both: both.map((exit) => DatabaseTesting.settled(Exit.asVoid(exit))),
            tom: yield* activeOn("demo-tom"),
          }).toEqual({
            again: undefined,
            written: null,
            unlocked: undefined,
            unlocks: 0,
            both: [undefined, undefined],
            tom: today,
          });
        }),
    );
  });
});

/**
 * Moves the unlocks' times from PostgreSQL's clock to this process's, which dates the sweep. A server has
 * one clock for both, but CI's nightly `test-clock-ahead` runs Node alone 60 days ahead.
 */
const onThisClock = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.toDateUtc(yield* DateTime.now);

  yield* sql`update account_unlock set unlocked_at = unlocked_at + (${now}::timestamptz - now())`;
});

describe.skipIf(Postgres18.socket === null)("An unlock", () => {
  // The live clock: an unlock notes the real day.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "is forgotten once the account signs in or syncs after it, even on the same day",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
          insert into account_activity (account_id, active_on) values ('demo-lena', '2025-06-10')
          on conflict (account_id) do update set active_on = excluded.active_on
        `;

          yield* Lockouts.add("demo-lena", "incident-1");
          yield* Lockouts.unlock("demo-lena");
          const lifted = yield* unlocks("demo-lena");

          yield* InactiveAccounts.seen("demo-lena");

          // Tom was active today before his lock, so his sign-in after the unlock notes no new day.
          yield* InactiveAccounts.seen("demo-tom");
          yield* Lockouts.add("demo-tom", "incident-1");
          yield* Lockouts.unlock("demo-tom");
          const liftedToday = yield* unlocks("demo-tom");

          yield* InactiveAccounts.seen("demo-tom");
          const today = Inactivity.dateAt(DateTime.toEpochMillis(yield* DateTime.now));
          const tom = yield* InactiveAccounts.standingOf("demo-tom");

          expect({
            lifted,
            afterSignIn: yield* unlocks("demo-lena"),
            liftedToday,
            afterSignInToday: yield* unlocks("demo-tom"),
            // Without the unlock, a sign-in today keeps the 13-month day, which is past the 30 days.
            tomGoes: Option.map(tom, (standing) =>
              CivilTime.format(InactiveAccounts.plan(standing, today).deletion),
            ),
          }).toEqual({
            lifted: 1,
            afterSignIn: 0,
            liftedToday: 1,
            afterSignInToday: 0,
            tomGoes: Option.some(CivilTime.format(Inactivity.deletionDay(today))),
          });
        }),
    );

    it.effect("a lock holds the deletion, and an unlock, full or to one way, gives 30 days", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { sent } = yield* Outbox;
        const today = Inactivity.dateAt(DateTime.toEpochMillis(yield* DateTime.now));
        const after = (days: number) => CivilTime.addDays(today, days);

        // Lena and Tom were last seen 14 months ago, and both locked. Lena was mailed for a day a
        // month ago, before her lock; Tom was locked before his warning day, so no mail named his.
        const lastDay = CivilTime.format(CivilTime.addMonths(today, -14));
        const named = CivilTime.format(CivilTime.addMonths(today, -1));

        yield* sql`delete from demo_account where account_id in ('demo-lena', 'demo-tom')`;
        yield* sql`
          insert into account_activity (account_id, active_on, warned_for)
          values ('demo-lena', ${lastDay}::date, ${named}::date),
            ('demo-tom', ${lastDay}::date, null)
          on conflict (account_id) do update
          set active_on = excluded.active_on, warned_for = excluded.warned_for
        `;

        yield* Lockouts.add("demo-lena", "incident-1");
        yield* Lockouts.add("demo-tom", "incident-1");

        const whileLocked = yield* InactiveAccounts.sweep(today);
        const listedWhileLocked = yield* goingSoon;

        // Lena is unlocked, and Tom may sign in by his password only.
        yield* Lockouts.unlock("demo-lena");
        yield* Lockouts.admitOnly("demo-tom", "password");
        yield* onThisClock;

        const unlockDay = yield* InactiveAccounts.sweep(today);
        const listedAfter = yield* goingSoon;
        const mails = [yield* Queue.take(sent), yield* Queue.take(sent)];
        const to = (address: string) => mails.find((mail) => mail.to === address);
        const newDay = DateText.formal(after(30));

        const quiet = yield* sweepDaily(CivilTime.format(after(1)), 29);
        const theirDay = yield* InactiveAccounts.sweep(after(30));

        expect({
          whileLocked,
          listedWhileLocked,
          unlockDay,
          listedAfter,
          lena: {
            day: to("lena@demo.studienbuch.app")?.subject.includes(newDay),
            locked: to("lena@demo.studienbuch.app")?.text.includes("gesperrt"),
          },
          tom: {
            day: to("tom@demo.studienbuch.app")?.subject.includes(newDay),
            locked: to("tom@demo.studienbuch.app")?.text.includes(
              "Dein Konto ist derzeit gesperrt",
            ),
          },
          quiet,
          theirDay,
          gone: [!(yield* exists("demo-lena")), !(yield* exists("demo-tom"))],
        }).toEqual({
          whileLocked: { deleted: 0, warned: 0, failed: 0 },
          listedWhileLocked: "none",
          unlockDay: { deleted: 0, warned: 2, failed: 0 },
          listedAfter: "2",
          lena: { day: true, locked: false },
          tom: { day: true, locked: true },
          quiet: { deleted: 0, warned: 0, failed: 0, days: 29 },
          theirDay: { deleted: 2, warned: 0, failed: 0 },
          gone: [true, true],
        });
      }),
    );
  });
});
