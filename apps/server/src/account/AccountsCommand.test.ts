import { describe, expect, layer } from "@effect/vitest";
import type { Keys } from "@stu/api/Keys";
import { Notebook, School } from "@stu/core";
import { TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { Sessions } from "../auth/Sessions.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { Containment } from "./Containment.ts";
import { Deletion } from "./Deletion.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { Access } from "../school/Access.ts";
import { Schools } from "../school/Schools.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { AccountLookupTesting } from "./AccountLookupTesting.ts";
import { AccountsCommand } from "./AccountsCommand.ts";

const { cardFrom, device, firstDevice, loginOf, passkey, signedIn, withoutAddress } =
  KeyStoreTesting;

/** `console accounts <args>`, with `stdin` as its standard input. */
const cli = (args: ReadonlyArray<string>, stdin = "") =>
  Command.runWith(
    Command.make("console").pipe(Command.withSubcommands([AccountsCommand.command])),
    {
      version: "test",
    },
  )(["accounts", ...args]).pipe(Effect.provide(AccountLookupTesting.onStdin(stdin)));

/** What `args` print, or the tag they fail with. */
const run = (args: ReadonlyArray<string>, stdin = "") =>
  Effect.gen(function* () {
    const before = (yield* TestConsole.logLines).length;

    const failed = yield* cli(args, stdin).pipe(
      Effect.as(Option.none<string>()),
      Effect.catch((error) => Effect.succeedSome(error._tag)),
    );

    const printed = (yield* TestConsole.logLines).slice(before).map(String);

    return Option.match(failed, {
      onNone: () => printed.join("\n").split("\n"),
      onSome: (tag) => tag,
    });
  });

/** How a `delete` without `--confirm` fails, and what it printed from its "Deleting" line on. */
const dryRun = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const before = (yield* TestConsole.logLines).length;
    const failed = yield* run(args);

    const printed = (yield* TestConsole.logLines)
      .slice(before)
      .flatMap((line) => String(line).split("\n"));

    return {
      failed,
      asks: printed.slice(printed.findIndex((line) => line.startsWith("Deleting "))),
    };
  });

/** An account's generation 0 published from `session`, as its first device does. */
const keyed = (account: string, session: string, fill: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const first = yield* firstDevice(account, fill);
    const publish = Option.some({ wrapper: first.device, session });
    yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));

    const add = (from: string, wrapper: Keys.Sealed, login = Option.none<string>()) =>
      KeyStore.addWrapper(account, from, wrapper, login);

    return { ...first, add };
  });

const passkeyRow = (account: string, id: string, credentialId: string, createdAt: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
        "backedUp", "createdAt", aaguid)
      values (${id}, 'key', ${account}, ${credentialId}, 0, 'multiDevice', true, ${createdAt},
        'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4')
    `,
  );

const address = "Lena.Beispiel@example.test";
const displayName = "Lena Beispiel";

/** What the operator tells the instructing school, whether the account is gone or not. */
const confirmation =
  "Tell the school only that its school's data for the account is deleted, the same whether the account is gone or not, and never name another school.";

/** Today in Germany as the database has it, when the tests' devices were last there. */
const today = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly day: string }>`
    select to_char(now() at time zone 'Europe/Berlin', 'DD.MM.YYYY') as day
  `,
).pipe(Effect.map(([row]) => row?.day));

describe.skipIf(Postgres18.socket === null)("AccountsCommand on PostgreSQL 18", () => {
  layer(
    Layer.mergeAll(
      SchoolTesting.database,
      TestCrypto.layer("AccountsCommand.test"),
      KeyStoreTesting.receipts,
    ),
  )((it) => {
    it.effect(
      "shows an account's lock, deletion day, schools, sessions, passkeys, card and keys, without its address",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const amSee = School.Id.make("am-see");
          const imWald = School.Id.make("im-wald");

          yield* sql`insert into space (id, kind) values (${amSee}, 'school'), (${imWald}, 'school')`;

          // The server keeps no display name, but a report must not print one that got there.
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified", "createdAt") values
              ('lena', ${displayName}, ${address.toLowerCase()}, true, '2026-09-02T08:00:00Z')
          `;

          yield* sql`
            insert into auth_account (id, "accountId", "providerId", "userId", password)
            values ('lena-password', 'lena', 'credential', 'lena', 'hash')
          `;

          yield* Access.admit("lena", amSee, Option.none(), Notebook.Id.make("nb-lena-see"));
          yield* SchoolTesting.alsoAt("lena", imWald, Notebook.Id.make("nb-lena-wald"));

          // Her browser holds the key. Her phone linked a passkey and then signed out.
          const browser = yield* signedIn("lena", 0);
          const phone = yield* signedIn("lena", 1);
          const tablet = yield* signedIn("lena", 2);
          const lena = yield* keyed("lena", browser, 10);
          yield* passkeyRow("lena", "pk-own", "cred-own", "2026-10-01T10:00:00Z");
          yield* lena.add(browser, yield* passkey("lena-prf-own", "cred-own", 11, lena.keys));
          yield* passkeyRow("lena", "pk-new", "cred-new", "2026-12-10T22:45:00Z");
          yield* lena.add(phone, yield* passkey("lena-prf-new", "cred-new", 12, lena.keys));
          yield* lena.add(browser, yield* cardFrom("lena-card", 13, lena.keys));
          yield* sql`delete from auth_session where id = ${phone}`;
          yield* sql.withTransaction(KeyStore.removed("lena"));

          yield* sql`
            update auth_session set "createdAt" = '2026-11-02T07:58:00Z', "updatedAt" = '2026-12-11T20:11:00Z',
              "userAgent" = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
            where id = ${browser}
          `;

          yield* sql`
            update auth_session set "createdAt" = '2026-12-10T22:41:00Z', "updatedAt" = '2026-12-10T22:41:00Z',
              "userAgent" = 'Studienbuch/49 CFNetwork/3826.500.131 Darwin/25.0.0'
            where id = ${tablet}
          `;

          yield* sql`
            update school_access set admitted_at = '2026-09-02T08:05:00Z' where account_id = 'lena'
          `;

          yield* sql`
            update key_wrapper set created_at = '2026-11-01T09:00:00Z' where id = 'lena-card'
          `;

          yield* sql`
            insert into recovery_event (account_id, kind, method, credential_id, at) values
              ('lena', 'sealsFetched', 'prf', 'cred-own', '2026-12-01T18:00:00Z'),
              ('lena', 'sealsFetched', 'code', null, '2026-11-20T17:30:00Z')
          `;

          yield* sql`insert into account_activity (account_id, active_on) values ('lena', '2026-12-12')`;

          yield* sql`
            insert into account_lockout (account_id, reason, locked_at)
            values ('lena', 'inc-2026-12-12a', '2026-12-12T21:04:00Z')
          `;

          const byAddress = yield* run(["show", "--email", "-"], address);

          expect({
            byAddress,
            byId: yield* run(["show", "--account", "lena"]),
          }).toEqual({
            byAddress: [
              "account   lena  created 2026-09-02T08:00:00.000Z  address confirmed  password yes",
              "lock      since 2026-12-12T21:04:00.000Z, reason inc-2026-12-12a",
              "activity  last 2026-12-12, deletion 2028-01-12, mail unsent, held while locked",
              "schools   2",
              "  am-see  admitted 2026-09-02T08:05:00.000Z  notebook nb-lena-see",
              "  im-wald  admitted 2026-09-02T08:05:00.000Z  notebook nb-lena-wald",
              "sessions  2",
              `  ${browser}  Chrome auf Linux  signed in 02.11.2026 um 8:58 (2026-11-02T07:58:00.000Z)  renewed 2026-12-11T20:11:00.000Z  device key lena-device`,
              `  ${tablet}  App auf iOS  signed in 10.12.2026 um 23:41 (2026-12-10T22:41:00.000Z)  renewed 2026-12-10T22:41:00.000Z  no device key`,
              "passkeys  2",
              `  pk-own  aaguid ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4  made 2026-10-01T10:00:00.000Z  opened the notebook 2026-12-01T18:00:00.000Z  linked by ${browser}, until the renewal`,
              `  pk-new  aaguid ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4  made 2026-12-10T22:45:00.000Z  never opened the notebook  linked by ${phone} (ended), until the renewal`,
              "card      doesn't sign in  opens the notebook  last used 2026-11-20T17:30:00.000Z  staged 0  unconfirmed 0",
              "keys      generation 0  renewal due (drops passkey links)  listed: device 1, passkey links 2, card 1",
            ],
            byId: byAddress,
          });

          const printed = (yield* TestConsole.logLines).map(String).join("\n").toLowerCase();

          expect({
            address: printed.includes(address.toLowerCase()),
            name: printed.includes(displayName.toLowerCase()),
          }).toEqual({ address: false, name: false });
        }),
    );

    it.effect(
      "shows the day a school's exit takes an account, or only its part there, also while locked",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const anDerBucht = School.Id.make("an-der-bucht");
          const amBerg = School.Id.make("am-berg");
          const amMoor = School.Id.make("am-moor");

          yield* sql`
            insert into space (id, kind)
            values (${anDerBucht}, 'school'), (${amBerg}, 'school'), (${amMoor}, 'school')
          `;

          yield* withoutAddress("jona");
          yield* withoutAddress("noah");
          yield* withoutAddress("lio");

          yield* Access.admit("jona", anDerBucht, Option.none(), Notebook.Id.make("nb-jona"));
          yield* Access.admit("noah", anDerBucht, Option.none(), Notebook.Id.make("nb-noah-bucht"));
          yield* SchoolTesting.alsoAt("noah", amBerg, Notebook.Id.make("nb-noah-berg"));
          yield* Access.admit("lio", anDerBucht, Option.none(), Notebook.Id.make("nb-lio-bucht"));
          yield* SchoolTesting.alsoAt("lio", amMoor, Notebook.Id.make("nb-lio-moor"));

          yield* sql`
            update school_access set admitted_at = '2026-09-02T08:05:00Z'
            where account_id in ('jona', 'noah', 'lio')
          `;

          yield* sql`
            insert into account_activity (account_id, active_on) values
              ('jona', '2026-12-12'), ('noah', '2026-12-12'), ('lio', '2026-12-12')
          `;

          yield* sql`
            insert into school_exit (school_id, choice, instructed_on, ends_on, recorded_by, recorded_at)
            values
              (${anDerBucht}, 'delete', '2027-06-15', '2027-07-31', 'hauke', '2027-06-15T09:00:00Z'),
              (${amMoor}, 'delete', '2027-06-15', '2028-03-31', 'hauke', '2027-06-15T09:00:00Z')
          `;

          yield* sql`
            insert into account_lockout (account_id, reason, locked_at)
            values ('jona', 'inc-2026-12-12b', '2026-12-12T21:04:00Z')
          `;

          const jona = yield* run(["show", "--account", "jona"]);
          const noah = yield* run(["show", "--account", "noah"]);
          const lio = yield* run(["show", "--account", "lio"]);
          const locked = yield* run(["locked"]);

          expect({
            jona: Array.isArray(jona) ? jona.slice(2, 6) : jona,
            noah: Array.isArray(noah) ? noah.slice(2, 7) : noah,
            lio: Array.isArray(lio) ? lio.slice(6, 7) : lio,
            locked: Array.isArray(locked)
              ? locked.filter((line) => line.startsWith("jona"))
              : locked,
          }).toEqual({
            jona: [
              "activity  last 2026-12-12, deletion 2028-01-12, mail no address, held while locked",
              "schools   1",
              "  an-der-bucht  admitted 2026-09-02T08:05:00.000Z  notebook nb-jona  exit, deletion 31.07.2027",
              "exit      account goes 31.07.2027 with an-der-bucht's exit, its only school",
            ],
            noah: [
              "activity  last 2026-12-12, deletion 2028-01-12, mail no address",
              "schools   2",
              "  am-berg  admitted 2026-09-02T08:05:00.000Z  notebook nb-noah-berg",
              "  an-der-bucht  admitted 2026-09-02T08:05:00.000Z  notebook nb-noah-bucht  exit, deletion 31.07.2027",
              "exit      an-der-bucht's part goes 31.07.2027 with its exit; the account stays at 1 school without an exit",
            ],
            // Its earlier exit leaves it at am-moor, and 13 months away come before am-moor's.
            lio: [
              "exit      account goes 12.01.2028 after 13 months away, before am-moor's exit on 31.03.2028",
            ],
            locked: [
              "jona  since 2026-12-12T21:04:00.000Z, reason inc-2026-12-12b, deletion 2028-01-12, mail no address, held while locked, account goes 31.07.2027 with an-der-bucht's exit, its only school",
            ],
          });
        }),
    );

    it.effect(
      "shows an account without an address by its card, an unconfirmed sign-up and a demo account",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* withoutAddress("tom");
          yield* sql`update auth_user set "createdAt" = '2026-10-05T09:00:00Z' where id = 'tom'`;

          const session = yield* signedIn("tom", 0);
          const tom = yield* keyed("tom", session, 20);
          // Made on a new account's first start, and not confirmed yet.
          const card = yield* cardFrom("tom-card", 21, tom.keys);
          yield* KeyStore.newCard("tom", session, card, loginOf(21), { confirms: true });
          yield* Containment.endSessions("tom");
          // A device whose sign-in was too old to confirm the card opened the notebook with it.
          yield* sql`update key_wrapper set created_at = '2026-10-05T09:01:00Z' where id = 'tom-card'`;

          yield* sql`
            insert into recovery_event (account_id, kind, method, at)
            values ('tom', 'sealsFetched', 'code', '2026-10-06T07:00:00Z')
          `;

          yield* sql`
            insert into auth_user (id, name, email, "emailVerified", "createdAt") values
              ('mia', '', 'mia.neu@example.test', false, '2026-12-12T06:00:00Z'),
              ('demo-ben', '', 'ben@demo.example.test', true, '2026-08-01T06:00:00Z')
          `;

          yield* sql`insert into demo_account (account_id, persona) values ('demo-ben', 'ben')`;

          expect({
            tom: yield* run(["show", "--account", "tom"]),
            mia: yield* run(["show", "--email", "-"], "MIA.NEU@example.test"),
            ben: (yield* run(["show", "--account", "demo-ben"])).slice(0, 3),
          }).toEqual({
            tom: [
              "account   tom  created 2026-10-05T09:00:00.000Z  address none  password no",
              "lock      none",
              "activity  last 2026-10-05, deletion 2027-11-05, mail no address",
              "schools   0",
              "sessions  0",
              "passkeys  0",
              "card      signs in  opens the notebook  last used 2026-10-06T07:00:00.000Z  staged 0  unconfirmed 1",
              // The console ended the session of the device that published the key, so the
              // renewal leaves it out.
              "keys      generation 0  renewal due (drops passkey links)  listed: device 0, passkey links 0, card 1",
            ],
            mia: [
              "account   mia  created 2026-12-12T06:00:00.000Z  address unconfirmed  password no",
              "lock      none",
              "activity  last 2026-12-12, deletion 2028-01-12, mail no address, or sooner by Expiry as an unfinished sign-up",
              "schools   0",
              "sessions  0",
              "passkeys  0",
              "card      none",
              "keys      none",
            ],
            ben: [
              "account   demo-ben  created 2026-08-01T06:00:00.000Z  address confirmed  password no",
              "lock      none",
              "activity  never deleted (demo account)",
            ],
          });
        }),
    );

    // incident-response.md's containment: Ida's phone was stolen, and she names it via her school.
    // She has no address, so her Notfallkarte signs in.
    it.effect(
      "removes the device a student names and tells the serving process, locks, unlocks for one way in, and locks every way again",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* withoutAddress("ida");
          const browser = yield* signedIn("ida", 0);
          const phone = yield* signedIn("ida", 1);
          const ida = yield* keyed("ida", browser, 30);
          yield* passkeyRow("ida", "ida-pk", "cred-ida", "2026-10-01T10:00:00Z");
          yield* ida.add(browser, yield* passkey("ida-prf", "cred-ida", 31, ida.keys));
          yield* ida.add(phone, yield* device("ida-phone", 32, ida.keys));
          yield* ida.add(phone, yield* passkey("ida-prf-planted", "cred-ida", 33, ida.keys));
          yield* ida.add(
            browser,
            yield* cardFrom("ida-card", 34, ida.keys),
            Option.some(loginOf(34)),
          );

          const told = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(yield* Sessions.listen, 1)),
            { startImmediately: true },
          );

          const timeless = (line: string) =>
            line.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>");

          /** What `args` print, each time as `<time>`, or the tag they fail with. */
          const step = (args: ReadonlyArray<string>) =>
            Effect.map(run(args), (printed) =>
              Predicate.isString(printed) ? printed : printed.map(timeless),
            );

          // Its sessions, lock and keys, as `accounts show` prints them.
          const shown = Effect.map(step(["show", "--account", "ida"]), (lines) =>
            Predicate.isString(lines)
              ? lines
              : lines.filter((line) => /^(?:lock|sessions|keys) /u.test(line)),
          );

          /** Nobody may have the code of a card the student hasn't confirmed. */
          const whileUnconfirmed = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
            yield* sql`
              update key_wrapper set unconfirmed_login = (
                select "accountId" from auth_account
                where "userId" = 'ida' and "providerId" = 'recovery-code'
              ) where id = 'ida-card'
            `;
            const answer = yield* step(args);
            yield* sql`update key_wrapper set unconfirmed_login = null where id = 'ida-card'`;

            return answer;
          });

          const steps = {
            removeCounted: yield* step(["remove", "--account", "ida", "--session", phone]),
            notIts: yield* step(["remove", "--account", "ida", "--session", "ben-0", "--confirm"]),
            removed: yield* step(["remove", "--account", "ida", "--session", phone, "--confirm"]),
            removedAgain: yield* step(["remove", "--account", "ida", "--session", phone]),
            afterRemove: yield* shown,
            locked: yield* step(["lock", "--account", "ida", "--reason", "inc-3", "--confirm"]),
            notItsWay: [
              yield* step(["unlock", "--account", "ida", "--only", "passkey:pk-thief"]),
              yield* step(["unlock", "--account", "ida", "--only", "password"]),
              yield* whileUnconfirmed(["unlock", "--account", "ida", "--only", "card"]),
            ],
            noSuchWay: yield* step(["unlock", "--account", "ida", "--only", "fingerprint"]),
            onlyCounted: yield* step(["unlock", "--account", "ida", "--only", "card"]),
            onlyCard: yield* step(["unlock", "--account", "ida", "--only", "card", "--confirm"]),
            onlyPasskey: yield* step([
              "unlock",
              "--account",
              "ida",
              "--only",
              "passkey:ida-pk",
              "--confirm",
            ]),
            afterOnly: yield* shown,
            lockedAgain: yield* step([
              "lock",
              "--account",
              "ida",
              "--reason",
              "inc-3",
              "--confirm",
            ]),
            afterLockAgain: yield* shown,
          };

          expect({
            ...steps,
            told: [...(yield* Fiber.join(told))],
            why: yield* Deletion.endedBy(phone),
            // What the dry runs said, which only the console shows.
            counted: (yield* TestConsole.logLines)
              .flatMap((line) => String(line).split("\n"))
              .filter((line) => /^(?:Removing|Unlocking) /u.test(line))
              .map(timeless),
          }).toEqual({
            removeCounted: "LockoutsCommand.NotConfirmed",
            notIts: "LockoutsCommand.NotItsSession",
            removed: [
              `Removed 1 device of ida (${phone}).`,
              "Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each wipes its entries and unsent changes when it connects again, and says it was removed from the account.",
              "Its key renewal is due. The first of its other devices that holds the key renews it, leaving out the removed devices and every passkey link; each passkey links itself again at its next use on a device with the key. Until then its encrypted changes wait.",
            ],
            removedAgain: "LockoutsCommand.NotItsSession",
            afterRemove: [
              "lock      none",
              "sessions  1",
              "keys      generation 0  renewal due (drops passkey links)  listed: device 1, passkey links 2, card 1",
            ],
            locked: expect.any(Array),
            notItsWay: Array.from({ length: 3 }, () => "LockoutsCommand.NotItsWay"),
            noSuchWay: "ShowHelp",
            onlyCounted: "LockoutsCommand.NotConfirmed",
            onlyCard: [
              "ida now signs in only with its Notfallkarte; every other way in still refuses.",
              'The first of its devices that signs in this way and holds the key renews it. Once `accounts show` prints no renewal due and the student has checked "Geräte und Schlüssel", run `accounts unlock` without --only.',
            ],
            onlyPasskey: [
              "ida now signs in only with passkey:ida-pk; every other way in still refuses.",
              'The first of its devices that signs in this way and holds the key renews it. Once `accounts show` prints no renewal due and the student has checked "Geräte und Schlüssel", run `accounts unlock` without --only.',
            ],
            afterOnly: [
              "lock      since <time>, reason inc-3, only passkey:ida-pk",
              "sessions  0",
              "keys      generation 0  renewal due (drops passkey links)  listed: device 0, passkey links 2, card 1",
            ],
            lockedAgain: expect.arrayContaining([
              "ida is locked already, since <time>, reason inc-3, only passkey:ida-pk.",
            ]),
            afterLockAgain: [
              "lock      since <time>, reason inc-3",
              "sessions  0",
              "keys      generation 0  renewal due (drops passkey links)  listed: device 0, passkey links 2, card 1",
            ],
            told: [phone],
            why: Option.some("deviceRemoved"),
            counted: [
              `Removing 1 device of ida (${phone}) signs each out, wipes it at its next connection, and makes its key renewal due. Its passkeys and Notfallkarte stay.`,
              "Unlocking ida, locked since <time>, reason inc-3, lets only its Notfallkarte sign in, until `accounts unlock` without --only. Admit it only if no photo or file of the card was on a lost device.",
            ],
          });
        }),
    );

    // incident-response.md's Art. 17 request through the school: Ben's account is locked, so he
    // can't delete it himself. His school checked who asked and forwards the id under Diagnose.
    it.effect(
      "deletes a locked account on its school's instruction, ends its live session as a deletion and records the instruction without the account",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const benAddress = "Ben.Beispiel@example.test";

          const amBerg = yield* Schools.simple({
            id: School.Id.make("am-berg"),
            school: { name: "Am Berg", timeZone: School.defaultTimeZone },
            today: School.today(undefined, 0),
            gradeLevels: [],
            subjects: [],
          });

          yield* Schools.publish(amBerg.data, SchoolTesting.replacing);

          // 23:30 UTC is already the next day in Germany, where the operator reads the date.
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified", "createdAt") values
              ('ben', 'Ben Beispiel', ${benAddress.toLowerCase()}, true, '2026-09-01T23:30:00Z'),
              ('demo-ole', '', 'ole@demo.example.test', true, default)
          `;
          // At no school and without an address.
          yield* withoutAddress("pia");

          yield* sql`insert into demo_account (account_id, persona) values ('demo-ole', 'ole')`;

          yield* sql`
            insert into auth_account (id, "accountId", "providerId", "userId", password)
            values ('ben-password', 'ben', 'credential', 'ben', 'hash')
          `;

          yield* Access.admit(
            "ben",
            School.Id.make("am-berg"),
            Option.none(),
            Notebook.Id.make("nb-ben"),
          );
          const phone = yield* signedIn("ben", 0);

          // Locked, then let in by his password alone, with which his laptop signed in again.
          yield* run(["lock", "--account", "ben", "--reason", "inc-4", "--confirm"]);
          yield* run(["unlock", "--account", "ben", "--only", "password", "--confirm"]);
          const laptop = yield* signedIn("ben", 1);

          const told = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(yield* Sessions.listen, 1)),
            { startImmediately: true },
          );

          const before = (yield* TestConsole.logLines).length;
          const instruction = "IGS 2026-12-12 Az. 17";

          const ben = [
            "delete",
            "--account",
            "ben",
            "--school",
            "am-berg",
            "--instruction",
            instruction,
            "--by",
            "hauke",
          ];

          const steps = {
            noInstruction: yield* run([...ben.slice(0, 5), "--by", "hauke"]),
            blankInstruction: yield* run([...ben.slice(0, 5), "--instruction", " ", "--by", "x"]),
            nobody: yield* run([...ben.slice(0, 7), "--by", " ", "--confirm"]),
            noSchool: yield* run([...ben.slice(0, 3), ...ben.slice(5), "--confirm"]),
            unknown: yield* run(["delete", "--account", "noa", ...ben.slice(3), "--confirm"]),
            demo: yield* run(["delete", "--account", "demo-ole", ...ben.slice(3)]),
            elsewhere: yield* run([...ben.slice(0, 4), "im-tal", ...ben.slice(5)]),
            elsewhereConfirmed: yield* run([
              ...ben.slice(0, 4),
              "im-tal",
              ...ben.slice(5),
              "--confirm",
            ]),
            dryRun: yield* dryRun(ben),
            pia: yield* run(["delete", "--account", "pia", ...ben.slice(3)]),
            deleted: yield* run([...ben, "--confirm"]),
            again: yield* run([...ben, "--confirm"]),
          };

          const printed = (yield* TestConsole.logLines)
            .slice(before)
            .flatMap((line) => String(line).split("\n"));

          expect({
            ...steps,
            told: [...(yield* Fiber.join(told))],
            why: { phone: yield* Deletion.endedBy(phone), laptop: yield* Deletion.endedBy(laptop) },
            left: yield* sql`
              select (select count(*)::int from auth_user where id = 'ben') as account,
                (select count(*)::int from account_lockout where account_id = 'ben') as lock,
                (select count(*)::int from school_access where account_id = 'ben') as schools
            `,
            recorded: yield* sql`
              select instruction, school_id as school, by from instructed_deletion
              where instruction = ${instruction}
            `,
            address: printed.join("\n").toLowerCase().includes(benAddress.toLowerCase()),
          }).toEqual({
            noInstruction: "ShowHelp",
            blankInstruction: "ShowHelp",
            nobody: "ShowHelp",
            noSchool: "ShowHelp",
            unknown: "AccountLookup.UnknownAccount",
            demo: "InstructedDeletion.DemoAccount",
            elsewhere: "Deletion.NotAtSchool",
            elsewhereConfirmed: "Deletion.NotAtSchool",
            deleted: [
              `Deleted the data of ben at am-berg (access, memberships, notebook) on the school's instruction ${instruction}, recorded with the school, the time and hauke.`,
              'am-berg was its only school, so the account is gone too, as "Konto löschen" deletes it. Ended 1 session. Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each of those devices wipes its entries and unsent changes when it connects again, and opens at the start. Devices that a lock or `sessions end --account` signed out in the 90 days before do the same when the app next starts or comes back on screen online. Devices signed out otherwise, as by a new password or Notfallkarte, keep their copy.',
              confirmation,
            ],
            again: "AccountLookup.UnknownAccount",
            dryRun: {
              failed: "LockoutsCommand.NotConfirmed",
              asks: [
                `Deleting the data of ben at am-berg on the school's instruction ${instruction} deletes its access, memberships and notebook there. am-berg is its only school, so the account goes too, as "Konto löschen" deletes it: its 1 session, passkeys, Notfallkarte and keys.`,
                "Match it against the instruction before --confirm:",
                "  Schule: am-berg (Am Berg)",
                "  Angemeldet am 02.09.2026",
                `  Zuletzt gemeldet am ${yield* today}`,
                "  Adresse: ja",
                "Where the instruction says when the student signed up, or whether with an address, it must fit. The last day must not come after the day the student lost access. If anything doesn't fit, ask the school again and delete nothing.",
                "It records the instruction, the school, the time and hauke, not the account.",
              ],
            },
            // At no school, so no school's instruction can name it.
            pia: "Deletion.NotAtSchool",
            told: [laptop],
            // The lock signed the phone out, and it wipes itself now too.
            why: { phone: Option.some("accountDeleted"), laptop: Option.some("accountDeleted") },
            left: [{ account: 0, lock: 0, schools: 0 }],
            recorded: [{ instruction, school: "am-berg", by: "hauke" }],
            address: false,
          });
        }),
    );

    // The Urbs legal thread, 12.12.: each school is controller only for its own part, and its
    // confirmation never names the student's other schools.
    it.effect(
      "deletes only the instructing school's part of an account at two schools, keeps the account, and names no other school after the dry run",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const school = (id: string, name: string) =>
            Effect.gen(function* () {
              const { data } = yield* Schools.simple({
                id: School.Id.make(id),
                school: { name, timeZone: School.defaultTimeZone },
                today: School.today(undefined, 0),
                gradeLevels: [],
                subjects: [],
              });

              yield* Schools.publish(data, SchoolTesting.replacing);
            });

          yield* school("am-see", "Am See");
          yield* school("im-tal", "Im Tal");
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified", "createdAt")
            values ('kim', '', 'kim@example.test', true, '2026-09-01T08:00:00Z')
          `;

          for (const at of ["am-see", "im-tal"]) {
            yield* SchoolTesting.alsoAt(
              "kim",
              School.Id.make(at),
              Notebook.Id.make(`nb-kim-${at}`),
            );
          }

          yield* signedIn("kim", 0);
          const instruction = "Am See 2026-12-12 Az. 3";

          const kim = [
            "delete",
            "--account",
            "kim",
            "--school",
            "am-see",
            "--instruction",
            instruction,
            "--by",
            "hauke",
          ];

          const asked = yield* dryRun(kim);
          const before = (yield* TestConsole.logLines).length;
          const deleted = yield* run([...kim, "--confirm"]);

          const printed = (yield* TestConsole.logLines)
            .slice(before)
            .flatMap((line) => String(line).split("\n"))
            .join("\n");

          expect({
            asked,
            deleted,
            names: ["im-tal", "Im Tal"].filter((other) => printed.includes(other)),
            schools:
              yield* sql`select school_id as school from school_access where account_id = 'kim'`,
            sessions: yield* sql`select id from auth_session where "userId" = 'kim'`,
          }).toEqual({
            asked: {
              failed: "LockoutsCommand.NotConfirmed",
              asks: [
                `Deleting the data of kim at am-see on the school's instruction ${instruction} deletes its access, memberships and notebook there. The account is at 1 other school, so it stays, and its devices drop the notebook at their next pull.`,
                "Match it against the instruction before --confirm:",
                "  Schule: am-see (Am See)",
                "  Schule: im-tal (Im Tal)",
                "  Angemeldet am 01.09.2026",
                `  Zuletzt gemeldet am ${yield* today}`,
                "  Adresse: ja",
                "Where the instruction says when the student signed up, or whether with an address, it must fit. The last day must not come after the day the student lost access. If anything doesn't fit, ask the school again and delete nothing.",
                "It records the instruction, the school, the time and hauke, not the account.",
              ],
            },
            deleted: [
              `Deleted the data of kim at am-see (access, memberships, notebook) on the school's instruction ${instruction}, recorded with the school, the time and hauke.`,
              "The account stays, since another school keeps it. Its devices drop the notebook at their next pull, those online within seconds. Devices signed out before, as by a lock, keep their copy until they sign in again.",
              confirmation,
            ],
            names: [],
            schools: [{ school: "im-tal" }],
            sessions: [{ id: "kim-0" }],
          });
        }),
    );

    // The console answers whoever runs it on the server, who can read the database anyway, so
    // telling the two apart would leak nothing. It still never prints the address it was given.
    it.effect(
      "answers an address without an account the same whether the server knows it or not, and never repeats it",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const known = "noa.weg@example.test";

          // A sign-up code for an address whose account `Expiry` deleted.
          yield* sql`
            insert into auth_verification (id, identifier, value, "expiresAt")
            values ('code-noa', ${`email-verification-otp-${known}`}, '123456', now() + interval '1 hour')
          `;

          const failure = (args: ReadonlyArray<string>, stdin = "") =>
            cli(args, stdin).pipe(
              Effect.flip,
              Effect.map((error) => ({
                tag: error._tag,
                message:
                  error._tag === "AccountLookup.UnknownAccount" ? error[CliError.userMessage] : "",
              })),
            );

          const [knownAddress, unknownAddress] = [
            yield* failure(["show", "--email", "-"], known),
            yield* failure(["show", "--email", "-"], "nie.gesehen@example.test"),
          ];

          expect({
            same: knownAddress,
            unknownAddress,
            repeated: knownAddress.message.includes("noa"),
            unknownId: (yield* failure(["show", "--account", "noa"])).tag,
            both: yield* run(["show", "--account", "noa", "--email", "-"], known),
            neither: yield* run(["show"]),
            inArguments: yield* run(["show", "--email", known]),
            emptyStdin: yield* run(["show", "--email", "-"]),
          }).toEqual({
            same: unknownAddress,
            unknownAddress: {
              tag: "AccountLookup.UnknownAccount",
              message: "No account has this address",
            },
            repeated: false,
            unknownId: "AccountLookup.UnknownAccount",
            both: "AccountLookup.AccountRequired",
            neither: "AccountLookup.AccountRequired",
            inArguments: "AccountLookup.AddressInArguments",
            emptyStdin: "AccountLookup.NoAddress",
          });
        }),
    );
  });
});
