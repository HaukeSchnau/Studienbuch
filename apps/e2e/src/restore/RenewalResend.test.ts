import { describe, expect, layer } from "@effect/vitest";
import type { Keys } from "@stu/api/Keys";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { Homework } from "@stu/core";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { Ports, SyncClient } from "@stu/sync/client";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

const sessions = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from auth_session where "userId" = ${account} order by id
    `,
  ).pipe(Effect.map((rows) => rows.map(({ id }) => id)));

/** The encrypted homework the server holds in `notebook`, which it can't read. */
const stored = (notebook: string, id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      select 1 from sync_row where space_id = ${notebook} and id = ${id} and ct is not null
    `,
  ).pipe(Effect.map((rows) => rows.length));

const nothing = { sessions: [], passkeys: [], card: false };

/**
 * The soak's sequence of 21.12.: the backup is from before the notebook's first entry. Then the
 * laptop writes homework, unless `laptopWrote` is false, and removes a phone, which renews the key,
 * and the server goes back. The tablet has been offline since the backup, or since it saw the
 * renewal when `tabletSaw`, and the laptop is offline at the end.
 */
const wentBack = Effect.fnUntraced(function* (
  account: string,
  {
    tabletSaw = false,
    laptopWrote = true,
  }: { readonly tabletSaw?: boolean; readonly laptopWrote?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* KeyStoreTesting.neverRestored;
  const notebook = yield* AppServerTesting.student(account);
  yield* sql`
    insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
      "backedUp", "createdAt")
    values (${`${account}-passkey`}, 'key', ${account}, ${`${account}-credential`}, 0, 'multiDevice',
      true, now())
  `;
  const phone = yield* KeyStoreTesting.signedIn(account, 3);

  const laptop = yield* AppServerTesting.device(
    account,
    yield* KeyStoreTesting.signedIn(account, 1),
  );

  const tablet = yield* AppServerTesting.device(
    account,
    yield* KeyStoreTesting.signedIn(account, 2),
  );

  const prf = Redacted.make(new Uint8Array(32).fill(7));
  const credential = `${account}-credential`;

  yield* laptop.online;
  yield* laptop.run(NotebookKeys.settle);
  yield* laptop.settled;
  yield* laptop.run(NotebookKeys.addPasskeyWrapper(credential, prf));
  yield* tablet.online;
  yield* tablet.run(NotebookKeys.usePasskey(credential, Option.some(prf)));
  const before = { laptop: yield* laptop.settled, tablet: yield* tablet.settled };
  yield* tablet.latch(true);
  yield* KeyStoreTesting.backup;

  const homework = (id: string, title: string) =>
    AppServerTesting.decodeHomework({ notebook, id, courseId: "MA23", title, dueOn: "2027-01-11" });

  const first = yield* homework("7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Seite 42, Nummer 3");

  if (laptopWrote) yield* laptop.write(first);
  yield* laptop.settled;

  yield* laptop.run(
    Effect.flatMap(WaysInServer.Service, (ways) => ways.remove({ ...nothing, sessions: [phone] })),
  );
  yield* laptop.settled;

  /** What the server holds of the laptop's homework, and whether the phone is signed in. */
  const server = Effect.all(
    {
      stored: stored(notebook, first.id),
      phone: Effect.map(sessions(account), (all) => all.includes(phone)),
    },
    { concurrency: 1 },
  );

  const renewed = yield* server;
  const due = yield* KeyStore.renewalDue(account);
  yield* laptop.latch(true);

  if (tabletSaw) {
    yield* tablet.latch(false);
    yield* tablet.settled;
    yield* tablet.latch(true);
  }

  yield* KeyStoreTesting.restore;

  expect({ before, renewed, due, restored: yield* server }).toEqual({
    before: { laptop: "current", tablet: "current" },
    renewed: { stored: laptopWrote ? 1 : 0, phone: false },
    due: false,
    restored: { stored: 0, phone: true },
  });

  return { laptop, tablet, notebook, server, homework };
});

/** "Ja, das gehört alles mir", as `WaysInState.remove` sends it. */
const review = Effect.gen(function* () {
  const ways = yield* WaysInServer.Service;
  const { keys, fresh } = yield* ways.list;
  const send = (rotation: Keys.Rotation) => ways.removeRenewing(nothing, rotation);
  expect(fresh).toBe(true);
  yield* NotebookKeys.removeRenewing(keys, new Set(), send);
  yield* NotebookKeys.renewReviewed(
    new Set(keys.wrappers.map(({ statement }) => statement.id)),
    send,
  );
});

/** Whether the line above the tabs asks for the other device, once `reconcile` found keys missing. */
const entryWaits = Effect.flatMap(SyncClient.Service, (sync) =>
  Effect.flatMap(sync.status.get, (status) => NotebookKeys.entryWaits(sync, status)),
);

describe.skipIf((Postgres18.socket ?? null) === null)("A server that went back to a backup", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    // The restored server lists no key for the notebook, and the laptop holds a newer one than it
    // will ever hear of unless it sends the renewal again.
    it.effect(
      "gets homework back that was written before a key renewal the backup doesn't have, on the student's other device too, and the removed phone stays out",
      () =>
        Effect.gen(function* () {
          const { laptop, tablet, server: holds } = yield* wentBack("lena");
          yield* laptop.latch(false);
          const stands = yield* laptop.settled;
          yield* tablet.latch(false);
          yield* tablet.settled;

          // Within the 35 days, Lena signs out on a school computer, as every day.
          const computer = yield* KeyStoreTesting.signedIn("lena", 0);
          yield* AppServerTesting.signOut(computer);

          const signedOut = {
            listed: (yield* sessions("lena")).includes(computer),
            due: yield* KeyStore.renewalDue("lena"),
            laptop: yield* laptop.settled,
          };

          expect({
            laptop: { stands, homework: yield* laptop.homework, waiting: yield* laptop.waiting },
            server: yield* holds,
            tablet: yield* tablet.homework,
            signedOut,
          }).toEqual({
            laptop: { stands: "current", homework: ["Seite 42, Nummer 3"], waiting: 0 },
            server: { stored: 1, phone: false },
            tablet: ["Seite 42, Nummer 3"],
            signedOut: { listed: false, due: false, laptop: "current" },
          });
        }),
    );

    // The laptop that removed the phone never comes back, as when it's lost or reinstalled.
    it.effect.each([
      { account: "noor", tabletSaw: true, phone: false },
      // Nothing tells the tablet: the server it finds is the one it knew.
      { account: "olga", tabletSaw: false, phone: true },
    ])(
      "a phone removed after the backup is signed in again, unless another device saw the removal: $tabletSaw",
      ({ account, tabletSaw, phone }) =>
        Effect.gen(function* () {
          const { tablet, server: holds } = yield* wentBack(account, { tabletSaw });
          yield* tablet.latch(false);
          const stands = yield* tablet.settled;

          expect({ stands, phone: (yield* holds).phone }).toEqual({ stands: "current", phone });
        }),
    );

    // The tablet opened the notebook anew before the laptop came back, so the renewal sent again
    // can't open its next key epoch, and another one waits for the student. Only the tablet can make
    // it: the laptop holds no key for what the tablet wrote.
    it.effect(
      "asks the student once where another device wrote first, even right after a sign-in, and then both devices hold everything",
      () =>
        Effect.gen(function* () {
          const { laptop, tablet, server: holds, homework } = yield* wentBack("mia");

          yield* tablet.latch(false);
          yield* tablet.settled;

          yield* tablet.write(
            yield* homework("1f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Vokabeln Unit 4"),
          );
          yield* tablet.settled;

          // Both signed in minutes ago, which reviews nothing.
          yield* laptop.latch(false);
          const stands = { laptop: yield* laptop.settled, tablet: yield* tablet.settled };

          const waits = {
            waiting: yield* laptop.waiting,
            held: yield* laptop.held,
            server: yield* holds,
          };

          // As if the tablet were lost: the laptop can't confirm in its place, and shows its homework.
          const alone = {
            refused: yield* Effect.flip(laptop.run(review)),
            homework: yield* laptop.homework,
          };

          // The tablet could confirm, but its connection broke off in the middle of the snapshot: the
          // first page moved the cursor, and the rows after it are from before.
          yield* tablet.latch(true);

          const cutOff = yield* tablet.run(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* sql`update sync_space set synced_at = null`;
              yield* sql`update base_row set version = 0`;
              const refused = yield* Effect.flip(review);
              yield* sql`update sync_space set version = null`;

              return refused;
            }),
          );

          yield* tablet.latch(false);

          yield* tablet.run(review);

          const reviewed = { tablet: yield* tablet.settled, laptop: yield* laptop.settled };
          yield* tablet.settled;
          const both = ["Seite 42, Nummer 3", "Vokabeln Unit 4"];

          expect({
            stands,
            waits,
            alone,
            cutOff,
            reviewed,
            waiting: [yield* laptop.waiting, yield* tablet.waiting],
            server: yield* holds,
            laptop: (yield* laptop.homework).toSorted(),
            tablet: (yield* tablet.homework).toSorted(),
          }).toEqual({
            stands: { laptop: "keys-missing", tablet: "unreviewed" },
            waits: {
              waiting: 1,
              held: Option.some("old-epoch"),
              server: { stored: 0, phone: false },
            },
            alone: {
              refused: NotebookKeys.Problem.make({ reason: "keys-missing" }),
              homework: ["Seite 42, Nummer 3"],
            },
            cutOff: NotebookKeys.Problem.make({ reason: "offline" }),
            reviewed: { tablet: "current", laptop: "current" },
            waiting: [0, 0],
            server: { stored: 1, phone: false },
            laptop: both,
            tablet: both,
          });
        }),
    );

    // Sync alone brings the laptop the key after the review. Its last `reconcile` still says that
    // keys are missing, and offline no other one follows.
    it.effect.each([
      { entry: "its own entry", account: "nele", laptopWrote: true, seals: true },
      { entry: "an entry that arrived", account: "ole", laptopWrote: false, seals: true },
      // As a public computer: the renewal doesn't reach it, and it asks to be unlocked again.
      { entry: "one without a seal of its own", account: "pia", laptopWrote: false, seals: false },
    ])(
      "$entry waits for the key only the other device holds, and nothing does after its review",
      ({ account, laptopWrote, seals }) =>
        Effect.gen(function* () {
          const { laptop, tablet, notebook, homework } = yield* wentBack(account, { laptopWrote });
          const id = "1f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
          yield* tablet.latch(false);
          yield* tablet.settled;
          yield* tablet.write(yield* homework(id, "Vokabeln Unit 4"));

          // Then nothing the tablet wrote stays closed on the laptop.
          if (laptopWrote) {
            yield* tablet.run(
              Effect.flatMap(SyncClient.Service, (sync) =>
                sync.mutate(Homework.delete, { notebook, id: Homework.Id.make(id) }),
              ),
            );
          }

          yield* tablet.settled;

          yield* laptop.latch(false);
          const before = { stands: yield* laptop.settled, waits: yield* laptop.run(entryWaits) };
          yield* tablet.settled;
          yield* tablet.run(review);

          if (!seals) {
            yield* laptop.run(
              Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.remove("device-seed")),
            );
          }

          yield* laptop.run(Effect.flatMap(SyncClient.Service, (sync) => sync.refresh));
          yield* laptop.latch(true);

          yield* laptop.write(
            yield* homework("2f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Nach dem Bestätigen"),
          );

          expect({
            before,
            after: { waiting: yield* laptop.waiting, waits: yield* laptop.run(entryWaits) },
          }).toEqual({
            before: { stands: "keys-missing", waits: true },
            after: { waiting: 1, waits: false },
          });
        }),
    );
  });
});
