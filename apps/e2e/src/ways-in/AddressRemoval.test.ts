import { describe, expect, layer } from "@effect/vitest";
import { Accounts } from "@stu/api/Accounts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { NotebookKeysTesting } from "@stu/app/src/features/keys/NotebookKeysTesting.ts";
import { AddressRemoval } from "@stu/app/src/features/ways-in/AddressRemoval.ts";
import { WaysIn } from "@stu/app/src/features/ways-in/WaysIn.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

const prf = Redacted.make(new Uint8Array(32).fill(7));

const post = Effect.fnUntraced(function* (
  path: string,
  body: Readonly<Record<string, string>>,
  session?: string,
) {
  const request = HttpClientRequest.post(`${Accounts.path}${path}`).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
  );

  const { status } = yield* (yield* HttpClient.HttpClient).execute(
    session === undefined
      ? request
      : HttpClientRequest.bearerToken(request, yield* AppServerTesting.tokenOf(session)),
  );

  return status;
});

// An account that signed up by email takes its address off (`AddressScreen`), on the app's own key
// steps against the server's own handlers. Wherever the student stops, a card in the drawer or the
// address still leads to the account and its notebook.
describe.skipIf((Postgres18.socket ?? null) === null)("Taking the address off", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    it.effect.each([
      { stop: "before the new card", account: "eda", steps: 0 },
      { stop: "at the new card", account: "fee", steps: 1 },
      { stop: "after typing it back", account: "gil", steps: 2 },
      { stop: "nowhere", account: "hal", steps: 3 },
    ] as const)("stopped $stop, nobody ends up outside", ({ account, steps }) =>
      Effect.gen(function* () {
        const own = `${account}-cred-own`;
        const notebook = yield* AppServerTesting.student(account);
        yield* AppServerTesting.passkeyRow(account, "own");
        const session = yield* KeyStoreTesting.signedIn(account, 0);
        const phone = yield* AppServerTesting.device(account, session);
        yield* phone.online;
        yield* phone.run(NotebookKeys.settle);
        yield* phone.settled;
        yield* phone.run(NotebookKeys.addPasskeyWrapper(own, prf));

        const homework = (id: string, title: string) =>
          Effect.flatMap(
            AppServerTesting.decodeHomework({
              notebook,
              id,
              courseId: "MA23",
              title,
              dueOn: "2027-01-11",
            }),
            phone.write,
          );

        yield* homework("7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Seite 42");
        const old = (yield* phone.run(NotebookKeys.replaceCard)).text;
        yield* phone.run(NotebookKeysTesting.cardSaved);
        yield* phone.settled;

        /** Another device: what `open` opens there. */
        const elsewhere = Effect.fnUntraced(function* (
          minutes: number,
          open:
            | ReturnType<typeof NotebookKeys.unlockWithCode>
            | ReturnType<typeof NotebookKeys.usePasskey>,
        ) {
          const other = yield* AppServerTesting.device(
            account,
            yield* KeyStoreTesting.signedIn(account, minutes),
          );

          yield* other.online;

          const opened = yield* other.run(
            open.pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            ),
          );

          if (opened) yield* other.settled;

          return { other, opened, homework: yield* other.homework };
        });

        const laptop = yield* elsewhere(5, NotebookKeys.usePasskey(own, Option.some(prf)));

        const card =
          steps > 0
            ? Option.some((yield* phone.run(NotebookKeys.replaceCardToSignIn)).text)
            : Option.none();

        if (steps > 1 && Option.isSome(card)) {
          yield* phone.run(NotebookKeys.confirmCard(Redacted.value(card.value)));
        }

        const next = WaysIn.withoutAddress(
          yield* phone.run(Effect.flatMap(WaysInServer.Service, (server) => server.list)),
        );

        // Before the card counts, an app that asked anyway is refused.
        const removal =
          steps === 2
            ? "not asked"
            : yield* post(
                Accounts.removeAddressPath,
                { email: `${account}@example.test` },
                session,
              );

        // The phone renews the key the old card's end made due, and writes on.
        yield* phone.settled;
        yield* homework("8a1f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Seite 43");
        yield* phone.settled;
        yield* laptop.other.settled;

        /** Whether the card signs in, and whether it opens the notebook on a new device. */
        const leads = Effect.fnUntraced(function* (text: Redacted.Redacted, minutes: number) {
          const code = yield* phone.run(NotebookKeys.typedCard(Redacted.value(text)));
          const login = yield* phone.run(NotebookKeys.cardLogin(code));
          const status = yield* post(Accounts.cardSignInPath, { login: Redacted.value(login) });

          const { opened } = yield* elsewhere(
            minutes,
            NotebookKeys.unlockWithCode(Redacted.value(text)),
          );

          return { signsIn: status === 200, opens: opened };
        });

        const passkey = yield* elsewhere(8, NotebookKeys.usePasskey(own, Option.some(prf)));

        expect({
          next,
          removal,
          old: yield* leads(old, 6),
          card: Option.isSome(card) ? yield* leads(card.value, 7) : null,
          // The passkey opens a new device after the renewal, and the laptop never signed out.
          passkey: passkey.homework.toSorted(),
          laptop: (yield* laptop.other.homework).toSorted(),
        }).toEqual({
          next: steps > 1 ? "card" : "new-card",
          removal: steps === 3 ? 200 : steps === 2 ? "not asked" : 400,
          old: { signsIn: false, opens: steps < 2 },
          card: steps === 0 ? null : { signsIn: steps > 1, opens: steps > 1 },
          passkey: ["Seite 42", "Seite 43"],
          laptop: ["Seite 42", "Seite 43"],
        });
      }),
    );

    it.effect("the key's renewal comes before the new card, or the student unlocks first", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("ida");
        const session = yield* KeyStoreTesting.signedIn("ida", 0);
        const phone = yield* AppServerTesting.device("ida", session);
        yield* phone.online;
        yield* phone.run(NotebookKeys.settle);
        yield* phone.settled;
        yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);
        yield* phone.settled;

        const laptop = yield* AppServerTesting.device(
          "ida",
          yield* KeyStoreTesting.signedIn("ida", 5),
        );

        yield* laptop.online;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`insert into key_renewal (account_id) values ('ida') on conflict do nothing`;
        const due = Effect.map(sql`select 1 from key_renewal`, (rows) => rows.length > 0);

        const answers = (device: typeof phone) =>
          Effect.gen(function* () {
            const left = yield* device.run(
              AddressRemoval.left.pipe(
                Effect.catchTags({
                  "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason),
                }),
              ),
            );

            return { left, due: yield* due };
          });

        expect({ locked: yield* answers(laptop), open: yield* answers(phone) }).toEqual({
          locked: { left: "locked", due: true },
          open: { left: "new-card", due: false },
        });
      }),
    );
  });
});
