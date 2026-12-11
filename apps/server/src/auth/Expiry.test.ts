import { assert, describe, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import { School } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { Expiry } from "./Expiry.ts";

const now = DateTime.makeUnsafe("2026-11-27T12:00:00Z");

const at = (offsetSeconds: number) =>
  DateTime.toDateUtc(DateTime.add(now, { seconds: offsetSeconds }));

const minutes = (count: number) => at(count * 60);

const school = School.Id.make("expiry-school");

interface Started {
  readonly created: Date;
  /** When a confirmation last set the password, if one did after the sign-up. */
  readonly passwordSet?: Date;
  /** The ends of the reservations its sign-ups carried. */
  readonly reservations?: ReadonlyArray<Date>;
  /** The expiry of the confirmation code stored for its address. */
  readonly code?: Date;
  readonly confirmed?: boolean;
  readonly email?: string;
}

/** An email sign-up as `Auth` leaves it: the account, its password, its sign-up rows and its code. */
const signUp = Effect.fnUntraced(function* (id: string, started: Started) {
  const sql = yield* SqlClient.SqlClient;
  const email = started.email ?? `${id}@example.test`;

  const { id: codeId } = yield* AccessCodes.ensure(
    { school, kind: "student", maxUses: 9 },
    "A7H5-0000-0000-0009",
  );

  yield* sql`
    insert into auth_user (id, name, email, "emailVerified", "createdAt", "updatedAt")
    values (${id}, '', ${email}, ${started.confirmed ?? false}, ${started.created}, ${started.created})
  `;
  yield* sql`
    insert into auth_account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
    values (${`${id}-password`}, ${id}, 'credential', ${id}, 'hash:0', ${started.created},
      ${started.passwordSet ?? started.created})
  `;

  for (const [index, ends] of (started.reservations ?? []).entries()) {
    yield* sql`
      with reserved as (
        insert into access_reservation (code_id, token_hash, expires_at, sign_ups)
        values (${codeId}, ${`${id}-${index}`}, ${ends}, 1) returning id
      )
      insert into access_sign_up (account_id, reservation_id, password_hash)
      select ${id}, id, 'hash:1' from reserved
    `;
  }

  if (started.code !== undefined) {
    yield* sql`
      insert into auth_verification (id, identifier, value, "expiresAt")
      values (${`${id}-code`}, ${`email-verification-otp-${email}`}, 'hash:0', ${started.code})
    `;
  }
});

/** The accounts of `ids` still there, in order. */
const left = (ids: ReadonlyArray<string>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql<{ readonly id: string }>`select id from auth_user where id in ${sql.in(ids)} order by id`,
      (rows) => rows.map((row) => row.id),
    ),
  );

describe.skipIf(Postgres18.socket === null)("Expiry on PostgreSQL 18", () => {
  layer(Layer.mergeAll(SchoolTesting.database, Deletion.ended))((it) => {
    it.effect("deletes what expired before now, and keeps a row expiring this very moment", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* SchoolTesting.account("ida");

        const session = (id: string, expires: Date) => sql`
          insert into auth_session (id, "expiresAt", token, "userId")
          values (${id}, ${expires}, ${id}, 'ida')
        `;

        const value = (id: string, identifier: string, expires: Date) => sql`
          insert into auth_verification (id, identifier, value, "expiresAt")
          values (${id}, ${identifier}, 'hash:0', ${expires})
        `;

        yield* session("lapsed", at(-1));
        yield* session("unused-for-a-year", at(-365 * 24 * 60 * 60));
        yield* session("this-moment", at(0));
        yield* session("live", at(90 * 24 * 60 * 60));
        yield* value("old-code", "email-verification-otp-ida@example.test", at(-1));
        yield* value("old-challenge", "passkey-challenge", at(-60));
        yield* value("code-this-moment", "forget-password-otp-ida@example.test", at(0));
        yield* value("code", "email-verification-otp-ida@example.test", at(15 * 60));

        yield* Expiry.sweep(now);

        const sessions = yield* sql<{ readonly id: string }>`
          select id from auth_session order by id
        `;

        const values = yield* sql<{ readonly id: string }>`
          select id from auth_verification order by id
        `;

        assert.deepStrictEqual(
          sessions.map((row) => row.id),
          ["live", "this-moment"],
        );
        assert.deepStrictEqual(
          values.map((row) => row.id),
          ["code", "code-this-moment"],
        );
      }),
    );

    it.effect("deletes a sign-up nobody can finish any more, and keeps every other account", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const old = minutes(-180);
        const lapsed = [minutes(-60)];

        yield* sql`insert into space (id, kind) values (${school}, 'school'), ('notebook', 'notebook')`;

        yield* signUp("nobody", { created: old, reservations: lapsed });
        // Better Auth writes the account before its code and the sign-up row.
        yield* signUp("young", { created: minutes(-1) });
        // Signed up again with a new reservation, whose code mail the hourly cap held back.
        yield* signUp("again", { created: old, reservations: [minutes(-60), minutes(30)] });
        // Its last code expired since the last run, which this run deletes.
        yield* signUp("coded", { created: old, reservations: lapsed, code: minutes(-5) });
        // Its confirmation set the password a moment ago, and its address is about to count.
        yield* signUp("confirming", {
          created: old,
          passwordSet: minutes(-10),
          reservations: lapsed,
        });
        yield* signUp("confirmed", { created: old, confirmed: true });
        yield* signUp("without-address", {
          created: old,
          email: "abc@konto.placeholder.invalid",
        });
        // It signs in with a passkey or a card, never a password.
        yield* sql`delete from auth_account where "userId" = 'without-address'`;
        yield* signUp("demo", { created: old });
        yield* sql`insert into demo_account (account_id, persona) values ('demo', 'expiry-demo')`;
        yield* signUp("signed-in", { created: old });
        yield* sql`
          insert into auth_session (id, "expiresAt", token, "userId")
          values ('signed-in', ${minutes(60)}, 'signed-in', 'signed-in')
        `;
        yield* signUp("admitted", { created: old });
        yield* sql`
          insert into school_access (account_id, school_id, notebook_id)
          values ('admitted', ${school}, 'notebook')
        `;

        const accounts = [
          "admitted",
          "again",
          "coded",
          "confirmed",
          "confirming",
          "demo",
          "nobody",
          "signed-in",
          "without-address",
          "young",
        ];

        yield* Expiry.sweep(now);

        assert.deepStrictEqual(
          yield* left(accounts),
          accounts.filter((id) => id !== "nobody"),
        );

        // Its sign-up rows went with it, and the code it carried spent no use to give back.
        const signUps = yield* sql<{ readonly account: string }>`
          select account_id as account from access_sign_up order by account_id
        `;

        const [code] = yield* sql<{ readonly uses: number }>`
          select uses from access_code where school_id = ${school}
        `;

        assert.deepStrictEqual(
          signUps.map((row) => row.account),
          ["again", "again", "coded", "confirming"],
        );
        assert.strictEqual(code?.uses, 0);

        // An hour on, the code is gone, and so is the reservation that kept the other.
        yield* Expiry.sweep(DateTime.add(now, { hours: 1 }));

        assert.deepStrictEqual(
          yield* left(accounts),
          accounts.filter((id) => !["nobody", "again", "coded"].includes(id)),
        );
      }),
    );
  });
});
