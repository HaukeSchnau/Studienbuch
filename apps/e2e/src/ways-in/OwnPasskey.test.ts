import { describe, expect, layer } from "@effect/vitest";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { NotebookKeysTesting } from "@stu/app/src/features/keys/NotebookKeysTesting.ts";
import { WaysIn as Rows } from "@stu/app/src/features/ways-in/WaysIn.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { Wrapper } from "@stu/e2ee";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { SchoolTesting } from "@stu/server/src/school/SchoolTesting.ts";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as DateTime from "effect/DateTime";
import { AppServerTesting } from "../device/AppServerTesting.ts";

const prf = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));
const names: Rows.Names = { here: "Laptop", bySession: () => Option.none() };

describe.skipIf((Postgres18.socket ?? null) === null)(
  "Removing a way in after Kurz bestätigen",
  () => {
    layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
      it.effect.each([
        { account: "ann", remove: "passkey", by: "password" },
        { account: "ben", remove: "passkey", by: "passkey" },
        { account: "cem", remove: "card", by: "password" },
        { account: "dea", remove: "card", by: "passkey" },
      ] as const)(
        "the student's own passkey opens the notebook on a new device, at once or after one use here: $remove removed, confirmed by $by",
        ({ account, remove, by }) =>
          Effect.gen(function* () {
            const notebook = yield* AppServerTesting.student(account);
            yield* AppServerTesting.passkeyRow(account, "own");
            const own = `${account}-cred-own`;

            const laptop = yield* AppServerTesting.device(
              account,
              yield* KeyStoreTesting.signedIn(account, 1),
            );

            yield* laptop.online;
            yield* laptop.run(NotebookKeys.settle);
            yield* laptop.settled;
            yield* laptop.run(NotebookKeys.addPasskeyWrapper(own, prf(7)));

            const homework = yield* AppServerTesting.decodeHomework({
              notebook,
              id: "7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55",
              courseId: "MA23",
              title: "Seite 42",
              dueOn: "2027-01-11",
            });

            yield* laptop.write(homework);
            yield* laptop.settled;

            if (remove === "passkey") {
              yield* AppServerTesting.passkeyRow(account, "second");
              yield* laptop.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-second`, prf(8)));
            } else
              yield* laptop.run(
                Effect.andThen(NotebookKeys.replaceCard, NotebookKeysTesting.cardSaved),
              );

            /** Signs in on a new device with the student's own passkey: what it opens there. */
            const elsewhere = Effect.fnUntraced(function* (minutes: number) {
              const fresh = yield* AppServerTesting.device(
                account,
                yield* KeyStoreTesting.signedIn(account, minutes),
              );

              yield* fresh.online;

              const problem = yield* fresh.run(
                NotebookKeys.usePasskey(own, Option.some(prf(7))).pipe(
                  Effect.as("opened"),
                  Effect.catchTags({
                    "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason),
                  }),
                ),
              );

              if (problem === "opened") yield* fresh.settled;

              return { problem, homework: yield* fresh.homework };
            });

            const before = yield* elsewhere(2);

            // Later that week: no passkey is at hand, and the sign-in is too old, so the student confirms.
            yield* laptop.run(
              Effect.flatMap(NotebookKeys.PasskeyAtHand, (passkey) => passkey.forget),
            );
            yield* laptop.confirm(yield* KeyStoreTesting.signedIn(account, 0));

            if (by === "passkey")
              yield* laptop.run(NotebookKeys.afterConfirmation(own, Option.some(prf(7))));
            yield* laptop.run(NotebookKeys.settle);
            yield* laptop.settled;

            // "Entfernen" and "Entfernen?", as `WaysInSections` sends it.
            const shown = Effect.gen(function* () {
              yield* NotebookKeys.ownWrapperNow;
              const list = yield* Effect.flatMap(WaysInServer.Service, (ways) => ways.list);

              return { list, rows: Rows.rows(list, names, yield* DateTime.now) };
            });

            yield* laptop.run(
              Effect.gen(function* () {
                const ways = yield* WaysInServer.Service;
                const { list, rows } = yield* shown;

                const row =
                  remove === "card"
                    ? Option.getOrThrow(rows.card)
                    : rows.passkeys.find((each) => each.passkey === `${account}-second`);

                if (row === undefined) return yield* Effect.die("nothing to remove");
                const choice = Rows.chosen(rows, new Set([row.key]));
                yield* NotebookKeys.removeRenewing(
                  list.keys,
                  Rows.dropped(list, rows, choice),
                  (rotation) =>
                    ways.removeRenewing(
                      {
                        sessions: [...choice.sessions],
                        passkeys: [...choice.passkeys],
                        card: choice.card,
                      },
                      rotation,
                    ),
                );
              }),
            );

            /** What each key round counts, which the line above the tabs goes by. */
            const counts = Effect.gen(function* () {
              const all: Array<{ readonly opens: boolean; readonly waits: boolean }> = [];

              const round = NotebookKeys.upkeep(
                () => Effect.void,
                (state) =>
                  NotebookKeys.opensOnNewDevice(state).pipe(
                    Effect.map((opens) => {
                      all.push({ opens, waits: state.droppedLink });
                    }),
                    Effect.orDie,
                  ),
              );

              yield* round;
              yield* round;

              return all;
            }).pipe(laptop.run);

            const atOnce = by === "passkey";
            // From the first round after the renewal on, and nothing between that isn't true.
            const renewed = yield* counts;
            const { rows } = yield* laptop.run(shown);
            const after = yield* elsewhere(3);
            yield* laptop.run(NotebookKeys.usePasskey(own, Option.some(prf(7))));
            const opened = { problem: "opened", homework: ["Seite 42"] };
            const opens = { opens: true, waits: false };
            const waits = { opens: false, waits: true };

            expect({
              before,
              opens: rows.passkeys.map((row) => row.wrappers.length > 0),
              after,
              used: yield* elsewhere(4),
              counts: [renewed, yield* counts],
            }).toEqual({
              before: opened,
              opens: [atOnce],
              after: atOnce ? opened : { problem: "passkey-no-match", homework: [] },
              used: opened,
              counts: [atOnce ? [opens, opens] : [waits, waits], [opens, opens]],
            });
          }),
      );

      it.effect(
        "a passkey counts as a way in once it opened the notebook, not once it signed in",
        () =>
          Effect.gen(function* () {
            const account = "lea";
            yield* AppServerTesting.student(account);
            yield* AppServerTesting.passkeyRow(account, "own");

            const laptop = yield* AppServerTesting.device(
              account,
              yield* KeyStoreTesting.signedIn(account, 0),
            );

            yield* laptop.online;
            yield* laptop.run(NotebookKeys.settle);
            yield* laptop.settled;

            /** What the notice above the tabs goes by: the key state the device's own steps read. */
            const opensNew = Effect.gen(function* () {
              let answer = Option.none<boolean>();

              yield* laptop.run(
                NotebookKeys.upkeep(
                  () => Effect.void,
                  (state) =>
                    NotebookKeys.opensOnNewDevice(state).pipe(
                      Effect.map((opens) => {
                        answer = Option.some(opens);
                      }),
                      Effect.orDie,
                    ),
                ),
              );

              return answer;
            });

            const use = (output: Option.Option<Redacted.Redacted<Uint8Array>>) =>
              laptop.run(NotebookKeys.usePasskey(`${account}-cred-own`, output));

            const before = yield* opensNew;
            yield* use(Option.none());
            const signedIn = yield* opensNew;
            yield* use(Option.some(prf(7)));
            const linked = yield* opensNew;

            expect({ before, signedIn, linked }).toEqual({
              before: Option.some(false),
              signedIn: Option.some(false),
              linked: Option.some(true),
            });
          }),
      );

      it.effect.each([
        { account: "oda", passkey: false, warns: true, after: "locked" },
        // The phone linked the passkey, and that link stays until a device renews the key.
        { account: "nea", passkey: true, warns: false, after: "opened" },
      ])(
        "a locked device says when it removes the last thing that opens the notebook: a passkey is left $passkey",
        ({ account, passkey, warns, after }) =>
          Effect.gen(function* () {
            yield* AppServerTesting.student(account);
            const lost = yield* KeyStoreTesting.signedIn(account, 1);
            const phone = yield* AppServerTesting.device(account, lost);
            yield* phone.online;
            yield* phone.run(NotebookKeys.settle);
            yield* phone.settled;
            const own = `${account}-cred-own`;

            if (passkey) {
              yield* AppServerTesting.passkeyRow(account, "own");
              yield* phone.run(NotebookKeys.addPasskeyWrapper(own, prf(7)));
            }

            const laptop = yield* AppServerTesting.device(
              account,
              yield* KeyStoreTesting.signedIn(account, 0),
            );

            yield* laptop.online;

            const read = Effect.gen(function* () {
              const list = yield* Effect.flatMap(WaysInServer.Service, (ways) => ways.list);

              return { list, rows: Rows.rows(list, names, yield* DateTime.now) };
            });

            const { list, rows } = yield* laptop.run(read);
            const step = Rows.review(list, rows, lost, new Set(), true, "");

            yield* laptop.run(
              Effect.flatMap(WaysInServer.Service, (ways) =>
                ways.remove({ sessions: [...step.choice.sessions], passkeys: [], card: false }),
              ),
            );

            const opens = yield* laptop.run(
              NotebookKeys.usePasskey(own, passkey ? Option.some(prf(7)) : Option.none()).pipe(
                Effect.as("opened"),
                Effect.catchTags({ "NotebookKeys.Problem": () => Effect.succeed("locked") }),
              ),
            );

            const left = yield* laptop.run(read);

            expect({
              before: Rows.opensElsewhere(rows),
              warns: Option.isSome(step.last),
              after: opens,
              phoneListed: left.rows.devices.some((row) => row.session === lost),
              elsewhere: Rows.opensElsewhere(left.rows),
            }).toEqual({
              before: true,
              warns,
              after,
              phoneListed: false,
              elsewhere: passkey,
            });
          }),
      );

      /** The session the student's own passkey link belongs to, and whether it lives. */
      const linkOf = (account: string) =>
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql<{ readonly session: string; readonly lives: boolean }>`
          select created_by_session as session,
            created_by_session in (select id from auth_session) as lives
          from key_wrapper where account_id = ${account} and kind = ${Wrapper.kindByte.prf}
        `,
        ).pipe(Effect.map(([link]) => link));

      /** Runs `effect` while the database takes no change to the account's wrappers. */
      const withoutMoves = <A, E, R>(account: string, effect: Effect.Effect<A, E, R>) =>
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          Effect.acquireUseRelease(
            Effect.andThen(
              sql.unsafe(`create function no_move() returns trigger language plpgsql
                as $$ begin raise exception 'no move'; end $$`),
              sql.unsafe(`create trigger no_move before update on key_wrapper for each row
                when (new.account_id = '${account}') execute function no_move()`),
            ),
            () => effect,
            () => Effect.orDie(sql`drop function no_move cascade`),
          ),
        );

      it.effect.each([
        { account: "eli", names: "the new session", link: "eli-0", lives: true },
        // The answer was lost, and the device sends it again.
        { account: "fay", names: "the new session, twice", link: "fay-0", lives: true },
        // The request was lost. The old session lives on with its link.
        { account: "gus", names: "nothing, as it never arrived", link: "gus-1", lives: true },
        // The app one release back, or someone with a stolen old token alone.
        { account: "hal", names: "no session", link: "hal-1", lives: false },
        { account: "ida", names: "another account's session", link: "ida-1", lives: false },
        { account: "jan", names: "a token that is no session", link: "jan-1", lives: false },
        { account: "kai", names: "a session that ended", link: "kai-1", lives: false },
        { account: "leo", names: "a token no header carries", link: "leo-1", lives: false },
        // The link would go with the old session, so the sign-out fails, and that session lives on.
        {
          account: "mio",
          names: "the new session, but the move fails",
          link: "mio-1",
          lives: true,
        },
      ])(
        "a sign-out that names $names moves the link of its own device only",
        ({ account, names, link, lives }) =>
          Effect.gen(function* () {
            yield* AppServerTesting.student(account);
            yield* AppServerTesting.passkeyRow(account, "own");
            const old = yield* KeyStoreTesting.signedIn(account, 1);
            const laptop = yield* AppServerTesting.device(account, old);
            yield* laptop.online;
            yield* laptop.run(NotebookKeys.settle);
            yield* laptop.settled;
            yield* laptop.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-own`, prf(7)));

            const next = yield* AppServerTesting.tokenOf(
              yield* KeyStoreTesting.signedIn(account, 0),
            );

            switch (names) {
              case "the new session, twice":
                yield* AppServerTesting.signOut(old, { replacedBy: next });
                yield* AppServerTesting.signOut(old, { replacedBy: next });
                break;
              case "the new session":
                yield* AppServerTesting.signOut(old, { replacedBy: next });
                break;
              case "no session":
                yield* AppServerTesting.signOut(old, {});
                break;
              case "another account's session":
                yield* SchoolTesting.account(`${account}-other`);
                yield* AppServerTesting.signOut(old, {
                  replacedBy: yield* AppServerTesting.tokenOf(
                    yield* KeyStoreTesting.signedIn(`${account}-other`, 0),
                  ),
                });
                break;
              case "a token that is no session":
                yield* AppServerTesting.signOut(old, { replacedBy: "made-up" });
                break;
              case "a token no header carries":
                yield* AppServerTesting.signOut(old, { replacedBy: "€" });
                break;
              case "the new session, but the move fails":
                yield* withoutMoves(account, AppServerTesting.signOut(old, { replacedBy: next }));
                break;
              case "a session that ended":
                yield* AppServerTesting.signOut(`${account}-0`, {});
                yield* AppServerTesting.signOut(old, { replacedBy: next });
                break;
              default:
            }

            expect(yield* linkOf(account)).toEqual({ session: link, lives });
          }),
      );
    });
  },
);
