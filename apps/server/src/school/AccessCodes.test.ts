import { describe, expect, layer } from "@effect/vitest";
import { School, Studienbuch } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolExitTesting } from "./SchoolExitTesting.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";

const school = School.Id.make("am-see");

const data: Schools.Data = {
  id: school,
  school: { name: "Schule am See", timeZone: "Europe/Berlin" },
  schoolYears: {},
  terms: {},
  subjects: {},
  classes: {},
  courses: {},
  offerings: {},
  teachers: {},
  rooms: {},
  closures: {},
  weekLabels: {},
  lessons: {},
  exams: {},
};

/**
 * Runs `first` in a transaction that stays open until `second` waits for its locks, then lets both
 * finish, as two requests at the same moment would.
 */
const atOnce = <A, E, R, B, E2, R2>(
  first: Effect.Effect<A, E, R>,
  second: Effect.Effect<B, E2, R2>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const done = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();

    const one = yield* Effect.forkChild(
      sql.withTransaction(
        Effect.tap(Effect.exit(first), () =>
          Effect.andThen(Deferred.succeed(done, undefined), Deferred.await(release)),
        ),
      ),
    );

    yield* Deferred.await(done);
    const other = yield* second.pipe(Effect.exit, Effect.forkChild);
    yield* DatabaseTesting.someoneWaits;
    yield* Deferred.succeed(release, undefined);

    return [yield* Fiber.join(one), yield* Fiber.join(other)] as const;
  });

/** The code's row, as `lockHeld` takes it after the reservation's. */
const codeRow = (code: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`select 1 from access_code where id = ${code} for update`,
  );

const uses = (code: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly uses: number; readonly reserved: number }>`
      select c.uses, (select count(*)::int from access_reservation r where r.code_id = c.id) as reserved
      from access_code c where c.id = ${code}
    `,
  ).pipe(Effect.map(([row]) => row));

describe.skipIf(Postgres18.socket === null)("AccessCodes on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect("two students confirming a single-use code at once spend it once", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);

        const minted = yield* AccessCodes.mint({
          school,
          kind: "student",
          maxUses: 1,
        });

        const ben = yield* AccessCodes.reserve(minted.code);
        const eva = yield* AccessCodes.reserve(minted.code);

        // Signing up holds nothing, so both may.
        const signedUp = [
          yield* SchoolTesting.signUp("ben", ben.token),
          yield* SchoolTesting.signUp("eva", eva.token),
        ];

        const [one, other] = yield* atOnce(
          AccessCodes.admitConfirmed("ben", Option.some(ben.token)),
          AccessCodes.admitConfirmed("eva", Option.some(eva.token)),
        );

        expect({
          signedUp,
          one: one._tag === "Success" && Option.isSome(one.value),
          other: other._tag === "Success" && Option.isNone(other.value),
          eva: yield* SchoolTesting.memberships("eva"),
          stored: yield* uses(minted.id),
          // Spent, so the code is gone for anyone else.
          again: (yield* Effect.exit(AccessCodes.reserve(minted.code)))._tag,
        }).toEqual({
          signedUp: [true, true],
          one: true,
          other: true,
          eva: [],
          stored: { uses: 1, reserved: 2 },
          again: "Failure",
        });
      }),
    );

    it.effect("two students confirming one code during a publish are both admitted after it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Schools.publish(data, SchoolTesting.replacing);
        const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
        const lou = yield* AccessCodes.reserve(minted.code);
        const noa = yield* AccessCodes.reserve(minted.code);
        yield* SchoolTesting.signUp("lou", lou.token);
        yield* SchoolTesting.signUp("noa", noa.token);

        // An earlier sign-up of Lou's, whose reservation lapsed with her password saved. A
        // redemption clears such passwords, so it would wait for her if she held the row.
        const lapsed = yield* AccessCodes.mint({ school, kind: "student", maxUses: 1 });
        yield* SchoolTesting.signUp(
          "lou",
          (yield* AccessCodes.reserve(lapsed.code)).token,
          Option.some("hash"),
        );

        yield* sql`
          update access_reservation set expires_at = '2000-01-01' where code_id = ${lapsed.id}
        `;
        const { release } = yield* DatabaseTesting.holding(Schools.holdSpaces(school, "update"));

        // On `serve`'s pool, with its limits. Both wait for the school, and each must outlast
        // the pool's lock timeout, so a code locked across that wait would fail the second.
        const confirming = (account: string, token: string) =>
          AccessCodes.admitConfirmed(account, Option.some(token)).pipe(
            Effect.provide(
              SyncServer.writers(Studienbuch.schema).pipe(
                Layer.provideMerge(DatabaseTesting.serving),
              ),
            ),
            Effect.forkChild,
          );

        const first = yield* confirming("lou", lou.token);
        yield* DatabaseTesting.someoneWaits;
        const second = yield* confirming("noa", noa.token);
        const both = Effect.all([Fiber.join(first), Fiber.join(second)], { concurrency: 2 });

        // A confirmation that gave up fails the race with the pool's lock timeout.
        yield* Effect.raceFirst(
          DatabaseTesting.waitedFor(2, Database.limits.lock + 1_000),
          Effect.asVoid(both),
        );

        // Another student of the class redeems the code meanwhile.
        const late = yield* Effect.exit(
          AccessCodes.reserve(minted.code).pipe(Effect.provide(DatabaseTesting.serving)),
        );

        yield* release;
        const admitted = yield* both;

        expect({
          late: late._tag,
          admitted: admitted.map(Option.isSome),
          stored: yield* uses(minted.id),
        }).toEqual({
          late: "Success",
          admitted: [true, true],
          stored: { uses: 2, reserved: 3 },
        });
      }),
    );

    // Each holds the school before the account and the reservation, which `Access.admit` takes
    // only after both.
    it.effect(
      "every sign-up's admission during a publish waits for it before it holds the account",
      () =>
        Effect.gen(function* () {
          yield* Schools.publish(data, SchoolTesting.replacing);
          const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
          const confirming = yield* AccessCodes.reserve(minted.code);
          const card = yield* AccessCodes.reserve(minted.code);
          const passkey = yield* AccessCodes.reserve(minted.code);
          yield* SchoolTesting.signUp("ava", confirming.token);
          yield* AccessCodes.takeUse(card.token);
          yield* SchoolTesting.account("bo");
          yield* AccessCodes.takeUse(passkey.token);
          yield* SchoolTesting.account("cy");
          yield* AccessCodes.claim(passkey.token, "cy");

          const pushed = [
            yield* SchoolTesting.pushDuringPublish(
              school,
              "ava",
              AccessCodes.admitConfirmed("ava", Option.some(confirming.token)),
            ),
            yield* SchoolTesting.pushDuringPublish(
              school,
              "bo",
              AccessCodes.admitSignedUp("bo", card.token),
            ),
            // The admissions job, which admits a passkey sign-up whose admission failed.
            yield* SchoolTesting.pushDuringPublish(school, "cy", AccessCodes.admitPending),
          ].map((raced) => raced.pushed);

          const admitted = yield* Effect.forEach(
            ["ava", "bo", "cy"],
            (account) =>
              Effect.map(SchoolTesting.memberships(account), (lines) =>
                lines.includes("school am-see reader"),
              ),
            { concurrency: 1 },
          );

          expect({ pushed, admitted }).toEqual({
            pushed: ["Success", "Success", "Success"],
            admitted: [true, true, true],
          });
        }),
    );

    it.effect(
      "a sign-up without an address takes the use before its account exists, and of two racing for the last one, one gets it",
      () =>
        Effect.gen(function* () {
          yield* Schools.publish(data, SchoolTesting.replacing);
          const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 1 });
          const ada = yield* AccessCodes.reserve(minted.code);
          const cem = yield* AccessCodes.reserve(minted.code);

          const usable = [
            yield* AccessCodes.usable(ada.token),
            yield* AccessCodes.usable(cem.token),
          ];

          const [one, other] = yield* atOnce(
            AccessCodes.takeUse(ada.token),
            AccessCodes.takeUse(cem.token),
          );

          // A sign-up that made no account gives its use back, and can take it again.
          yield* AccessCodes.returnUse(ada.token);
          const returned = yield* uses(minted.id);
          const again = yield* AccessCodes.takeUse(ada.token);

          yield* SchoolTesting.account("ada");
          const admitted = yield* AccessCodes.admitSignedUp("ada", ada.token);
          // Once it admitted its account, the use stays spent.
          yield* AccessCodes.returnUse(ada.token);

          expect({
            usable,
            one: one._tag === "Success" && one.value,
            other: other._tag === "Success" && !other.value,
            returned,
            again,
            admitted: Option.isSome(admitted),
            ada: (yield* SchoolTesting.memberships("ada")).filter((line) =>
              line.startsWith("school"),
            ),
            stored: yield* uses(minted.id),
            after: [yield* AccessCodes.usable(ada.token), yield* AccessCodes.usable(cem.token)],
          }).toEqual({
            usable: [true, true],
            one: true,
            other: true,
            returned: { uses: 0, reserved: 2 },
            again: true,
            admitted: true,
            ada: ["school am-see reader"],
            stored: { uses: 1, reserved: 2 },
            after: [false, false],
          });
        }),
    );

    it.effect(
      "admits a passkey sign-up's claimed account once, and gives back the use of one never made",
      () =>
        Effect.gen(function* () {
          yield* Schools.publish(data, SchoolTesting.replacing);
          const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 5 });
          const ida = yield* AccessCodes.reserve(minted.code);
          const ghost = yield* AccessCodes.reserve(minted.code);

          yield* AccessCodes.takeUse(ida.token);
          yield* AccessCodes.takeUse(ghost.token);
          yield* SchoolTesting.account("ida");
          yield* AccessCodes.claim(ida.token, "ida");
          // Better Auth's transaction never made this one.
          yield* AccessCodes.claim(ghost.token, "ghost");

          // A sign-up whose request failed after its account was made keeps the use.
          yield* AccessCodes.returnUse(ida.token);
          yield* AccessCodes.admitPending;
          const again = yield* AccessCodes.admitSignedUp("ida", ida.token);
          const beforeReturn = yield* uses(minted.id);
          yield* AccessCodes.returnUse(ghost.token);

          expect({
            again,
            ida: (yield* SchoolTesting.memberships("ida")).filter((line) =>
              line.startsWith("school"),
            ),
            beforeReturn,
            stored: yield* uses(minted.id),
            usable: yield* AccessCodes.usable(ghost.token),
          }).toEqual({
            again: Option.none(),
            ida: ["school am-see reader"],
            beforeReturn: { uses: 2, reserved: 2 },
            stored: { uses: 1, reserved: 2 },
            usable: true,
          });
        }),
    );

    it.effect(
      "admits through the confirming device's reservation, if this address carried it",
      () =>
        Effect.gen(function* () {
          yield* Schools.publish(data, SchoolTesting.replacing);
          const code = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
          const mine = yield* AccessCodes.reserve(code.code);
          const someone = yield* AccessCodes.reserve(code.code);
          yield* SchoolTesting.signUp("mia", mine.token);

          const elsewhere = yield* AccessCodes.admitConfirmed("mia", Option.some(someone.token));
          yield* SchoolTesting.signUp("mia", mine.token);
          const none = yield* AccessCodes.admitConfirmed("mia", Option.none());
          yield* SchoolTesting.signUp("mia", mine.token);
          const own = yield* AccessCodes.admitConfirmed("mia", Option.some(mine.token));

          expect([elsewhere, none, Option.isSome(own)]).toEqual([
            Option.none(),
            Option.none(),
            true,
          ]);
        }),
    );

    it.effect("two accounts of one reservation confirming at once spend its code once", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);

        const minted = yield* AccessCodes.mint({
          school,
          kind: "student",
          maxUses: 1,
        });

        const { token } = yield* AccessCodes.reserve(minted.code);
        // A mistyped address, then the right one: two accounts from one reservation.
        yield* SchoolTesting.signUp("lena", token);
        yield* SchoolTesting.signUp("lena-2", token);

        // Each has taken its account before the first spends the use, which clears the
        // passwords of every sign-up with the reservation, the second's among them.
        const [one, other] = yield* DatabaseTesting.behind(
          codeRow(minted.id),
          AccessCodes.admitConfirmed("lena", Option.some(token)),
          AccessCodes.admitConfirmed("lena-2", Option.some(token)),
        );

        expect({
          one: DatabaseTesting.settled(Exit.map(one, Option.isSome)),
          other: DatabaseTesting.settled(other),
          lena: (yield* SchoolTesting.memberships("lena")).filter((line) =>
            line.startsWith("school"),
          ),
          lena2: yield* SchoolTesting.memberships("lena-2"),
          stored: yield* uses(minted.id),
        }).toEqual({
          one: true,
          other: Option.none(),
          lena: ["school am-see reader"],
          lena2: [],
          stored: { uses: 1, reserved: 1 },
        });
      }),
    );

    it.effect("two accounts signed up on the same two devices confirm at once, one on each", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);
        // A code for each device, so neither confirmation waits for the other's code.
        const once = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
        const twice = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
        const phone = yield* AccessCodes.reserve(once.code);
        const tablet = yield* AccessCodes.reserve(twice.code);

        yield* Effect.forEach(
          [
            ["kai", phone.token],
            ["pia", phone.token],
            ["kai", tablet.token],
            ["pia", tablet.token],
          ] as const,
          ([account, token]) => SchoolTesting.signUp(account, token),
          { concurrency: 1 },
        );

        // Both have taken their sign-ups and codes when their admissions wait. Each then spends
        // its use, which clears the password of the other's sign-up with that reservation.
        const [kai, pia] = yield* DatabaseTesting.behind(
          Effect.flatMap(SqlClient.SqlClient, (sql) => sql`lock table school_access in share mode`),
          AccessCodes.admitConfirmed("kai", Option.some(phone.token)),
          AccessCodes.admitConfirmed("pia", Option.some(tablet.token)),
        );

        expect({
          admitted: [
            DatabaseTesting.settled(Exit.map(kai, Option.isSome)),
            DatabaseTesting.settled(Exit.map(pia, Option.isSome)),
          ],
          stored: [yield* uses(once.id), yield* uses(twice.id)],
        }).toEqual({
          admitted: [true, true],
          stored: [
            { uses: 1, reserved: 1 },
            { uses: 1, reserved: 1 },
          ],
        });
      }),
    );

    it.effect(
      "a confirmation and a sign-up without an address with the same reservation spend it once",
      () =>
        Effect.gen(function* () {
          yield* Schools.publish(data, SchoolTesting.replacing);
          const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
          const { token } = yield* AccessCodes.reserve(minted.code);
          // The device signed its address up, then a card, before it confirmed the address.
          yield* SchoolTesting.signUp("jan", token, Option.some("hash-jan"));

          // The card's sign-up holds the reservation by the time the confirmation has taken the
          // address's sign-up, whose password spending the use clears.
          const [card, confirmed] = yield* DatabaseTesting.behind(
            codeRow(minted.id),
            AccessCodes.takeUse(token),
            AccessCodes.admitConfirmed("jan", Option.some(token)),
          );

          expect({
            card: DatabaseTesting.settled(card),
            confirmed: DatabaseTesting.settled(confirmed),
            jan: yield* SchoolTesting.memberships("jan"),
            stored: yield* uses(minted.id),
          }).toEqual({
            card: true,
            confirmed: Option.none(),
            jan: [],
            stored: { uses: 1, reserved: 1 },
          });
        }),
    );

    it.effect("two confirmations of one sign-up at once admit it once", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);

        const minted = yield* AccessCodes.mint({
          school,
          kind: "student",
          maxUses: 2,
        });

        const { token } = yield* AccessCodes.reserve(minted.code);
        yield* SchoolTesting.signUp("ivo", token);

        // The second starts while the first holds what it took.
        const [first, second] = yield* DatabaseTesting.behind(
          codeRow(minted.id),
          AccessCodes.admitConfirmed("ivo", Option.some(token)),
          AccessCodes.admitConfirmed("ivo", Option.some(token)),
        );

        expect({
          admitted: [
            DatabaseTesting.settled(Exit.map(first, Option.isSome)),
            DatabaseTesting.settled(Exit.map(second, Option.isSome)),
          ],
          ivo: yield* SchoolTesting.memberships("ivo"),
          stored: yield* uses(minted.id),
        }).toEqual({
          admitted: [true, false],
          ivo: expect.arrayContaining(["school am-see reader"]),
          stored: { uses: 1, reserved: 1 },
        });
      }),
    );

    // A hash of the student's password, often tied to a mistyped or a stranger's address, must not
    // stay in the database once nothing can confirm with it.
    it.effect(
      "forgets the passwords a reservation's sign-ups chose once it is spent or lapsed",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* Schools.publish(data, SchoolTesting.replacing);

          const code = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
          const spent = yield* AccessCodes.reserve(code.code);

          // A mistyped address, then the right one, which confirms and spends the reservation.
          yield* SchoolTesting.signUp("ida-typo", spent.token, Option.some("hash-ida-typo"));
          yield* SchoolTesting.signUp("ida", spent.token, Option.some("hash-ida"));
          yield* AccessCodes.admitConfirmed("ida", Option.some(spent.token));

          const lapsing = yield* AccessCodes.reserve(code.code);

          yield* SchoolTesting.signUp("ole", lapsing.token, Option.some("hash-ole"));
          yield* TestClock.adjust("2 hours");

          // The next redemption comes after the first has lapsed; its own sign-up keeps its hash.
          const live = yield* AccessCodes.reserve(code.code);

          yield* SchoolTesting.signUp("eva", live.token, Option.some("hash-eva"));
          yield* AccessCodes.reserve(code.code);

          const kept = yield* sql<{ readonly account: string; readonly hash: string | null }>`
          select account_id as account, password_hash as hash from access_sign_up
          where account_id in ('ida-typo', 'ole', 'eva') order by account_id
        `;

          expect(kept).toEqual([
            { account: "eva", hash: "hash-eva" },
            { account: "ida-typo", hash: null },
            { account: "ole", hash: null },
          ]);
        }),
    );

    it.effect("a reservation creates a few accounts at most, and a spent one no more", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);

        const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
        const { token } = yield* AccessCodes.reserve(minted.code);

        const claims = yield* Effect.forEach(
          ["mia", "mia-2", "mia-3", "mia-4"],
          (account) => SchoolTesting.signUp(account, token),
          { concurrency: 1 },
        );

        yield* AccessCodes.admitConfirmed("mia", Option.some(token));

        expect({
          claims,
          afterSpent: yield* AccessCodes.claimSignUp(token),
          unknown: yield* AccessCodes.claimSignUp("not a reservation of this server at all"),
        }).toEqual({
          claims: [true, true, true, false],
          afterSpent: false,
          unknown: false,
        });
      }),
    );

    it.effect("refuses a code that is revoked, expired, used up or mistyped", () =>
      Effect.gen(function* () {
        yield* Schools.publish(data, SchoolTesting.replacing);
        const once = yield* AccessCodes.mint({ school, kind: "student", maxUses: 1 });
        const { token } = yield* AccessCodes.reserve(once.code);
        yield* SchoolTesting.signUp("tom", token);
        yield* AccessCodes.admitConfirmed("tom", Option.some(token));

        const revoked = yield* AccessCodes.mint({
          school,
          kind: "student",
          maxUses: 30,
        });

        yield* AccessCodes.revoke(revoked.id);

        const expired = yield* AccessCodes.mint({
          school,
          kind: "student",
          maxUses: 30,
          // The TestClock starts at 0, so this is past.
          expiresAt: DateTime.makeUnsafe(-1).pipe(DateTime.toDateUtc, Option.some),
        });

        const outcome = (code: string) =>
          Effect.map(Effect.exit(AccessCodes.reserve(code)), (exit) =>
            exit._tag === "Success" ? "reserved" : "refused",
          );

        expect({
          usedUp: yield* outcome(once.code),
          revoked: yield* outcome(revoked.code),
          expired: yield* outcome(expired.code),
          mistyped: yield* outcome(`${revoked.code.slice(0, -1)}0`),
          // Lower case and no hyphens still name the code.
          retyped: yield* Effect.flatMap(
            AccessCodes.mint({ school, kind: "student", maxUses: 30 }),
            (fresh) => outcome(fresh.code.replaceAll("-", "").toLowerCase()),
          ),
        }).toEqual({
          usedUp: "refused",
          revoked: "refused",
          expired: "refused",
          mistyped: "refused",
          retyped: "reserved",
        });
      }),
    );

    it.effect(
      "a recorded exit ends the school's codes as a revocation does, and a cancel brings them back and admits the confirmation it held back",
      () =>
        Effect.gen(function* () {
          const ending = School.Id.make("am-see-exit-codes");
          yield* Schools.publish({ ...data, id: ending }, SchoolTesting.replacing);
          const minted = yield* AccessCodes.mint({ school: ending, kind: "student", maxUses: 30 });

          // Sign-ups under way: one confirms its address, one reserved and signs up next, and one
          // signs up with a passkey.
          const confirming = yield* AccessCodes.reserve(minted.code);
          yield* SchoolTesting.signUp("ben-exit", confirming.token);
          const reserved = yield* AccessCodes.reserve(minted.code);
          const passkey = yield* AccessCodes.reserve(minted.code);

          yield* SchoolExitTesting.record(ending);

          const reserves = Effect.map(
            Effect.exit(AccessCodes.reserve(minted.code)),
            Exit.isSuccess,
          );

          const recorded = {
            reserve: yield* reserves,
            claim: yield* SchoolTesting.signUp("eva-exit", reserved.token),
            usable: yield* AccessCodes.usable(passkey.token),
            takeUse: yield* AccessCodes.takeUse(passkey.token),
            confirm: Option.isSome(
              yield* AccessCodes.admitConfirmed("ben-exit", Option.some(confirming.token)),
            ),
            ben: yield* SchoolTesting.memberships("ben-exit"),
          };

          yield* SchoolExit.cancel(ending);

          const cancelled = {
            ben: (yield* SchoolTesting.memberships("ben-exit")).length > 0,
            reserve: yield* reserves,
            claim: yield* SchoolTesting.signUp("ida-exit", reserved.token),
            usable: yield* AccessCodes.usable(passkey.token),
            takeUse: yield* AccessCodes.takeUse(passkey.token),
            confirm: Option.isSome(
              yield* AccessCodes.admitConfirmed("ida-exit", Option.some(reserved.token)),
            ),
            ida: (yield* SchoolTesting.memberships("ida-exit")).length > 0,
          };

          expect({ recorded, cancelled, stored: yield* uses(minted.id) }).toEqual({
            recorded: {
              reserve: false,
              claim: false,
              usable: false,
              takeUse: false,
              confirm: false,
              ben: [],
            },
            cancelled: {
              ben: true,
              reserve: true,
              claim: true,
              usable: true,
              takeUse: true,
              confirm: true,
              ida: true,
            },
            // Ben's at the cancel, Ida's confirmation and the passkey's, none while the exit stood.
            stored: { uses: 3, reserved: 4 },
          });
        }),
    );
  });
});
