/**
 * Every short sequence of a student's steps with their Notfallkarten, on the app's own key steps
 * against the server's key store on PostgreSQL 18. Each step runs in a savepoint that is taken back
 * after it, so a sequence costs only its last step, and a state seen before isn't walked again.
 */
import { WaysIn as WaysInApi } from "@stu/api/WaysIn";
import { Keys } from "@stu/api/Keys";
import { KeyServer } from "@stu/app/src/features/keys/KeyServer.ts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { LateCard } from "@stu/app/src/features/ways-in/LateCard.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { SessionStore } from "@stu/app/src/infra/auth/SessionStore.ts";
import { Device } from "@stu/app/src/infra/device/Device.ts";
import { AccountKey, CryptoSuite, RecoveryCode, Wrapper } from "@stu/e2ee";
import { CardLogins } from "@stu/server/src/auth/CardLogins.ts";
import { FreshSignIn } from "@stu/server/src/auth/FreshSignIn.ts";
import { WithoutAddress } from "@stu/server/src/auth/WithoutAddress.ts";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { SchoolTesting } from "@stu/server/src/school/SchoolTesting.ts";
import { Ports } from "@stu/sync/client";
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

export * as CardStepsTesting from "./CardStepsTesting.ts";

const hash = (...parts: ReadonlyArray<Uint8Array | string>) => {
  const all = NodeCrypto.createHash("sha256");

  for (const part of parts) all.update(part);

  return new Uint8Array(all.digest());
};

/** `bytes` at the length a format asks for. Only the first 32 carry anything. */
const padded = (bytes: Uint8Array, length: number) => {
  const all = new Uint8Array(length);
  all.set(bytes.subarray(0, Math.min(bytes.length, length)));

  return all;
};

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/**
 * A suite of hashes, since a thousand sequences take too long on real curves. It hides nothing, but a
 * wrong key still opens nothing, and what another key signed doesn't verify.
 */
export const crypto = Layer.effect(
  CryptoSuite.Service,
  Effect.sync(() => {
    let draws = 0;

    const drawn = () => {
      draws += 1;

      return hash(`draw ${draws}`);
    };

    const tag = (key: Uint8Array, nonce: Uint8Array, text: Uint8Array, aad: Uint8Array) =>
      hash("tag", key, nonce, aad, text).subarray(0, 16);

    const signature = (publicKey: Uint8Array, message: Uint8Array) =>
      padded(hash("signature", publicKey, message), 64);

    return CryptoSuite.Service.of({
      randomBytes: (length) => Effect.sync(() => padded(drawn(), length)),
      sha256: (bytes) => Effect.sync(() => hash(bytes)),
      hmac: (key, bytes) => Effect.sync(() => hash("hmac", key, bytes)),
      hkdf: ({ ikm, salt, info, length }) =>
        Effect.sync(() => padded(hash("hkdf", ikm, salt, info), length)),
      aead: {
        seal: (key, nonce, text, aad) =>
          Effect.sync(() => new Uint8Array([...text, ...tag(key, nonce, text, aad)])),
        open: (key, nonce, sealed, aad) => {
          const text = sealed.slice(0, -16);

          return sameBytes(sealed.slice(-16), tag(key, nonce, text, aad))
            ? Effect.succeed(text)
            : Effect.fail(CryptoSuite.NotAuthentic.make());
        },
      },
      sign: {
        publicKey: (seed) => Effect.sync(() => hash("signing", seed)),
        sign: (seed, message) => Effect.sync(() => signature(hash("signing", seed), message)),
        verify: (publicKey, message, signed) =>
          Effect.sync(() => sameBytes(signed, signature(publicKey, message))),
      },
      kem: {
        publicKey: (seed) => Effect.sync(() => padded(hash("kem", seed), 1216)),
        validate: (publicKey) => Effect.succeed(publicKey.length === 1216),
        encapsulate: (publicKey) =>
          Effect.sync(() => {
            const secret = drawn();

            return {
              sharedSecret: hash("shared", publicKey.subarray(0, 32), secret),
              enc: padded(secret, 1120),
            };
          }),
        decapsulate: (enc, seed) =>
          Effect.sync(() => hash("shared", hash("kem", seed), enc.subarray(0, 32))),
      },
    });
  }),
);

type Name = "phone" | "tablet";

/** What one device holds. */
interface Held {
  readonly secrets: Map<Ports.SecretName, Uint8Array>;
  pin: Option.Option<AccountKey.Pin>;
  keys: Option.Option<AccountKey.Keys>;
  session: string;
  online: boolean;
  /** The next answer to a call that changes something gets lost. */
  losesAnswer: boolean;
}

/** A card's code on paper, as the student has it from the page of the device `from`. */
interface Slip {
  readonly name: string;
  readonly code: Redacted.Redacted<Uint8Array>;
  readonly from: Name;
  /** Which of the student's words was the last one for this card. 0 for none. */
  word: number;
}

/** Everything a step may change besides the database. */
interface World {
  readonly devices: Map<Name, Held>;
  slips: ReadonlyArray<Slip>;
  words: number;
  sessions: number;
}

const copyOf = (world: World): World => ({
  devices: new Map(
    [...world.devices].map(([name, held]) => [name, { ...held, secrets: new Map(held.secrets) }]),
  ),
  slips: world.slips.map((slip) => ({ ...slip })),
  words: world.words,
  sessions: world.sessions,
});

/** Where a walk begins. */
export interface Start {
  /** Without an address every card signs in. */
  readonly address: boolean;
  /**
   * `locked`: the phone signed up without a connection and shows a card, and the tablet made the
   * account's first key, so the phone's notebook is locked.
   */
  readonly phone: "open" | "locked";
  /** A card of the tablet's, or of the phone's where it is open, counts already. */
  readonly counts: boolean;
}

/** A rule that didn't hold, after the steps that led there. */
export interface Broken {
  readonly rule: string;
  readonly steps: ReadonlyArray<string>;
}

interface Step {
  readonly name: string;
  readonly by: Option.Option<Name>;
  /** The slip the student types, or says they have. */
  readonly typed?: string;
  readonly pressed?: string;
  readonly makes?: boolean;
  /** `done`, or why it didn't go through. */
  readonly run: Effect.Effect<string, never, Running>;
}

type Running =
  | CryptoSuite.Service
  | SqlClient.SqlClient
  | Effect.Services<ReturnType<typeof KeyStore.rotateKept | typeof KeyStore.addWrapper>>;

const encodeState = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** Takes a savepoint back once its steps were looked at. */
class Back extends Schema.TaggedError<Back, { readonly brand: unique symbol }>()(
  "CardStepsTesting.Back",
  {},
) {}

const takenBack = <R>(steps: Effect.Effect<void, never, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(Effect.andThen(steps, Effect.fail(Back.make()))),
  ).pipe(Effect.catchTags({ "CardStepsTesting.Back": () => Effect.void }), Effect.orDie);

/**
 * Walks every sequence of up to `depth` steps from `start`, the shortest first, and answers the
 * rules that broke, each with the first sequence that broke it, and how many steps it took.
 */
export const walk = Effect.fn("CardStepsTesting.walk")(function* (
  account: string,
  start: Start,
  depth: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<Running>();
  let world: World = { devices: new Map(), slips: [], words: 0, sessions: 0 };

  const on = (name: Name) => Option.getOrThrow(Option.fromNullishOr(world.devices.get(name)));

  const attempt = yield* SubscriptionRef.make<SessionStore.Attempt>({
    running: false,
    generation: 0,
  });

  const deviceLayer = (name: Name) => {
    const called = Effect.fnUntraced(
      function* <A, E>(call: (session: string) => Effect.Effect<A, E, Running>, changes: boolean) {
        const { online, session } = on(name);

        if (!online) return yield* KeyServer.Unreachable.make({ why: "offline" });
        const [live] = yield* sql`select 1 from auth_session where id = ${session}`;

        if (live === undefined) return yield* Keys.SignedOut.make();
        const answer = yield* call(session);

        if (changes && on(name).losesAnswer) {
          on(name).losesAnswer = false;

          return yield* KeyServer.Unreachable.make({ why: "offline" });
        }

        return answer;
      },
      Effect.catchIf(Schema.is(SqlError.SqlError), Effect.die),
      Effect.provideContext(services),
    );

    const asks = <A, E>(call: (session: string) => Effect.Effect<A, E, Running>) =>
      called(call, false);

    const changes = <A, E>(call: (session: string) => Effect.Effect<A, E, Running>) =>
      called(call, true);

    const server = KeyServer.Service.of({
      state: asks((session) => KeyStore.state(account, Option.some(session))),
      init: (record, wrapper) =>
        changes((session) =>
          KeyStore.publishFirst(account, record, Option.some({ wrapper, session })),
        ).pipe(Effect.asVoid),
      addWrapper: (wrapper, login) =>
        changes((session) =>
          KeyStore.addWrapper(account, session, wrapper, Option.map(login, Redacted.value)),
        ).pipe(Effect.asVoid),
      newCard: (wrapper, login, signsIn) =>
        changes((session) =>
          KeyStore.newCard(account, session, wrapper, Redacted.value(login), {
            confirms: true,
            signsIn,
          }),
        ),
      confirmCard: (login) =>
        changes((session) => KeyStore.confirmCard(account, session, Redacted.value(login))).pipe(
          Effect.asVoid,
        ),
      fetchSeals: (method) => asks((session) => KeyStore.fetchSeals(account, session, method)),
      rotate: (rotation) => changes((session) => KeyStore.rotateKept(account, session, rotation)),
      resend: () => Effect.die("No step restores the server"),
      demoRootKey: Effect.succeedNone,
    });

    const unlock = Effect.fnUntraced(function* (keys: AccountKey.Keys) {
      const held = on(name);
      held.secrets.set("root-key", Redacted.value(keys.rootKey));
      held.keys = Option.some(keys);
      held.pin = Option.some(yield* AccountKey.pinOf(yield* AccountKey.record(keys, "first")));
    }, Effect.orDie);

    // As the engine does: the device's own seal of the newest key, opened with its seed.
    const renewTo = Effect.fnUntraced(function* (generation: number) {
      const { keys, secrets } = on(name);
      const seed = secrets.get("device-seed");
      const own = yield* asks((session) => KeyStore.ownSeal(account, session));

      if (Option.isNone(keys) || seed === undefined || Option.isNone(own)) return false;
      const { seal, records } = own.value;
      const trusted = yield* AccountKey.record(keys.value, "first");

      const renewed = yield* Wrapper.renewed(
        Redacted.make(seed),
        seal.wrapperId,
        trusted,
        seal,
        records,
      );

      if (renewed.generation < generation) return false;
      yield* unlock(renewed);

      return true;
    });

    return Layer.mergeAll(
      Layer.succeed(KeyServer.Service)(server),
      Layer.succeed(Ports.DeviceSecrets)({
        get: (secret) => Effect.sync(() => Option.fromNullishOr(on(name).secrets.get(secret))),
        set: (secret, value) => Effect.sync(() => void on(name).secrets.set(secret, value)),
        remove: (secret) => Effect.sync(() => void on(name).secrets.delete(secret)),
      }),
      Layer.mock(Ports.KeyPin)({ get: Effect.sync(() => on(name).pin) }),
      Layer.succeed(NotebookKeys.Keyring)({
        unlock: (keys) => Effect.provideContext(unlock(keys), services),
        held: (generation) =>
          Effect.sync(() => Option.filter(on(name).keys, (keys) => keys.generation === generation)),
        renewTo: (generation) =>
          renewTo(generation).pipe(
            Effect.orElseSucceed(() => false),
            Effect.provideContext(services),
          ),
        // Nobody wrote in the notebook.
        rekey: () => Effect.succeedSome({ boxes: [], basis: [] }),
        keep: () => Effect.void,
        keepServed: Effect.void,
        toResend: () => Effect.succeed([]),
        opened: () => Effect.void,
      }),
      Layer.succeed(NotebookKeys.PasskeyAtHand)({
        get: Effect.succeedNone,
        hold: () => Effect.void,
        forget: Effect.void,
      }),
      Layer.effect(NotebookKeys.Guard)(Semaphore.make(1)),
      Layer.succeed(Ports.Session)({
        accountId: account,
        token: Effect.sync(() => Option.some(Redacted.make(on(name).session))),
        changes: Stream.empty,
        ended: () => Effect.void,
      }),
      Layer.succeed(SessionStore.Service)({
        current: Effect.succeedNone,
        changes: Stream.empty,
        signedIn: () => Effect.void,
        ended: () => Effect.void,
        holdAtSchoolEnd: () => Effect.void,
        forget: Effect.succeedNone,
        attempt,
      }),
      Layer.succeed(Device.PublicComputer)(false),
      Layer.mock(WaysInServer.Service)({
        // What `LateCard.again` reads of it.
        list: asks((session) =>
          Effect.gen(function* () {
            return WaysInApi.List.make({
              devices: [],
              passkeys: [],
              card: null,
              added: [],
              keys: yield* KeyStore.state(account, Option.some(session)),
              fresh: yield* FreshSignIn.isFresh(account, session),
            });
          }),
        ).pipe(
          Effect.catchTags({
            "KeyServer.Unreachable": ({ why }) =>
              Effect.fail(WaysInServer.Unreachable.make({ why })),
          }),
        ),
      }),
    );
  };

  const contexts = {
    phone: yield* Layer.build(deviceLayer("phone")),
    tablet: yield* Layer.build(deviceLayer("tablet")),
  };

  type App = Layer.Success<ReturnType<typeof deviceLayer>> | CryptoSuite.Service;

  const run = <A, E>(name: Name, step: Effect.Effect<A, E, App>) =>
    Effect.provide(step, contexts[name]);

  /** Runs a key step as its page does: `done`, or why it didn't go through. */
  const tried = (
    name: Name,
    step: Effect.Effect<
      unknown,
      NotebookKeys.Problem | Ports.SecretsUnavailable | WaysInServer.Unreachable | Keys.SignedOut,
      App
    >,
  ) =>
    run(name, step).pipe(
      Effect.as("done"),
      Effect.catchTags({
        "NotebookKeys.Problem": ({ reason }) => Effect.succeed<string>(reason),
        "WaysInServer.Unreachable": () => Effect.succeed("offline"),
        "Keys.SignedOut": () => Effect.succeed("signed-out"),
        "DeviceSecrets.SecretsUnavailable": Effect.die,
      }),
    );

  /** What the app does by itself while it is online: the key status, then the key's upkeep. */
  const background = Effect.fnUntraced(function* (name: Name) {
    for (let round = 0; round < 2 && on(name).online; round += 1) {
      yield* tried(name, NotebookKeys.settle);

      if (on(name).secrets.has("root-key")) {
        yield* tried(
          name,
          NotebookKeys.upkeep(() => Effect.void),
        );
      }
    }
  });

  /** The database's clock stands still in a transaction, so what it stamped moves back instead. */
  const pass = Effect.fnUntraced(function* (seconds: number) {
    const back = sql`make_interval(secs => ${seconds})`;
    yield* sql`update auth_session set "createdAt" = "createdAt" - ${back} where "userId" = ${account}`;
    yield* sql`update key_renewal set due_at = due_at - ${back} where account_id = ${account}`;
    yield* sql`update key_wrapper set created_at = created_at - ${back} where account_id = ${account}`;
  }, Effect.orDie);

  const signsIn = Effect.fnUntraced(function* (way: "password" | "card") {
    world.sessions += 1;
    const id = `${account}-${world.sessions}`;

    yield* sql`
      insert into auth_session (id, "expiresAt", token, "userId", way)
      values (${id}, now() + interval '90 days', ${id}, ${account}, ${way})
    `;

    return id;
  }, Effect.orDie);

  /** `Account.keep`: the last word ends, the typed card is held, and the new session takes over. */
  const keeps = Effect.fnUntraced(function* (
    name: Name,
    session: string,
    typed: Option.Option<NotebookKeys.CardIn>,
  ) {
    yield* run(name, NotebookKeys.endWord);

    if (Option.isSome(typed)) yield* run(name, NotebookKeys.holdCard(typed.value));
    const from = on(name).session;
    on(name).session = session;
    yield* KeyStore.authSteps.sessionReplaced(account, { from, to: session });
    yield* sql`delete from auth_session where id = ${from}`;
  }, Effect.orDie);

  const addSlip = (code: Redacted.Redacted<Uint8Array>, from: Name) => {
    const name = String(world.slips.length + 1);
    world.slips = [...world.slips, { name, code, from, word: 0 }];

    return name;
  };

  const makes = Effect.fnUntraced(function* (name: Name) {
    const made = yield* NotebookKeys.replaceCard;
    addSlip(yield* NotebookKeys.typedCard(Redacted.value(made.text)), name);

    return made;
  });

  const begins = Effect.gen(function* () {
    yield* SchoolTesting.account(account);

    if (!start.address) {
      yield* sql`update auth_user set email = ${WithoutAddress.placeholder()} where id = ${account}`;
    }

    const added = Effect.fnUntraced(function* (name: Name) {
      world.devices.set(name, {
        secrets: new Map(),
        pin: Option.none(),
        keys: Option.none(),
        session: yield* signsIn("password"),
        online: true,
        losesAnswer: false,
      });
    });

    yield* added("phone");

    if (start.phone === "locked") {
      const code = (yield* RecoveryCode.generate).bytes;
      addSlip(code, "phone");

      if (!start.address) {
        const login = Redacted.value(yield* NotebookKeys.cardLogin(code));
        yield* CardLogins.add(account, yield* CardLogins.digest(login));
      }

      yield* run("phone", NotebookKeys.holdCard({ code, endsAtSaved: true, unsaved: true }));
      yield* added("tablet");
      yield* background("tablet");
    }

    yield* background("phone");

    if (start.counts) {
      const name = start.phone === "locked" ? "tablet" : "phone";
      const made = yield* run(name, makes(name));

      yield* run(
        name,
        made.readBack
          ? NotebookKeys.confirmCard(Redacted.value(made.text))
          : NotebookKeys.cardSaved(made.text),
      );
      yield* background(name);
    }
  }).pipe(Effect.orDie);

  /** What the server and each device hold now, by the slips' names. */
  const look = Effect.gen(function* () {
    const state = yield* KeyStore.state(account, Option.none());
    const opens: Array<string> = [];
    const counts: Array<string> = [];
    const signIn: Array<string> = [];

    for (const { name, code } of world.slips) {
      const { publicKey } = yield* Wrapper.derive("code", code, account);
      const listed = state.wrappers.find((each) => sameBytes(each.statement.publicKey, publicKey));
      const login = Redacted.value(yield* NotebookKeys.cardLogin(code));

      const [known] = yield* sql`
        select 1 from auth_account
        where "userId" = ${account} and "accountId" = ${yield* CardLogins.digest(login)}
      `;

      // Its seal is of the newest key: a renewal deletes the older ones.
      if (listed !== undefined) opens.push(name);

      if (listed?.confirmed === true) counts.push(name);

      if (known !== undefined) signIn.push(name);
    }

    const held = new Map<
      Name,
      { readonly slip: string; readonly card: NotebookKeys.PendingCard }
    >();

    for (const name of world.devices.keys()) {
      const card = yield* run(name, NotebookKeys.pendingCard);

      const slip = world.slips.find((each) =>
        Option.exists(card, (holds) => NotebookKeys.sameCard(holds.code, each.code)),
      );

      if (Option.isSome(card)) held.set(name, { slip: slip?.name ?? "?", card: card.value });
    }

    return { state, opens, counts, signIn, held };
  }).pipe(Effect.orDie);

  type Seen = Effect.Success<typeof look>;

  const newest = ({ state }: Seen, { keys }: Held) => {
    const record = state.records.at(-1);

    return record !== undefined && Option.exists(keys, (each) => AccountKey.matches(each, record));
  };

  const stepsFor = (seen: Seen): ReadonlyArray<Step> =>
    [...world.devices].flatMap(([name, held]) => {
      const steps: Array<Step> = [];
      const waits = seen.held.get(name);
      const by = Option.some(name);

      const add = (step: Omit<Step, "by">) => {
        steps.push({ ...step, by, name: `${name}: ${step.name}` });

        // The server takes the first call that changes something, and the device never hears so.
        if (held.online && step.name !== "the connection goes") {
          steps.push({
            ...step,
            by,
            name: `${name}: ${step.name}, an answer gets lost`,
            run: Effect.suspend(() => {
              on(name).losesAnswer = true;

              return step.run;
            }),
          });
        }
      };

      if (held.online && newest(seen, held) && world.slips.length < 3) {
        add({ name: "makes a card", makes: true, run: tried(name, makes(name)) });
      }

      for (const slip of world.slips) {
        const own = waits?.slip === slip.name;
        const text = RecoveryCode.text(slip.code);
        const typed = Redacted.value(text);
        const card = { code: slip.code, endsAtSaved: false, unsaved: false };

        if (own && waits.card.late) {
          add({
            name: `says again that they have card ${slip.name}`,
            pressed: slip.name,
            run: tried(
              name,
              Effect.flatMap(LateCard.again, ({ readBack }) =>
                readBack ? Effect.void : NotebookKeys.cardSaved(text),
              ),
            ),
          });
        } else if (slip.from === name && !(own && waits.card.replacing)) {
          add({
            name: `says that they have card ${slip.name}`,
            pressed: slip.name,
            run: tried(name, NotebookKeys.cardSaved(text)),
          });
        }

        if (own && (waits.card.replacing || waits.card.late)) {
          add({
            name: `types card ${slip.name} back`,
            typed: slip.name,
            run: tried(name, NotebookKeys.confirmCard(typed)),
          });
        }

        if (held.online && !newest(seen, held)) {
          add({
            name: `unlocks with card ${slip.name}`,
            typed: slip.name,
            run: tried(name, NotebookKeys.unlockWithCode(typed)),
          });
        }

        if (held.online && seen.signIn.includes(slip.name)) {
          add({
            name: `signs in with card ${slip.name}`,
            typed: slip.name,
            run: Effect.gen(function* () {
              yield* keeps(name, yield* signsIn("card"), Option.some(card));

              return yield* tried(name, NotebookKeys.takeCard(card));
            }),
          });
        }
      }

      add({
        name: held.online ? "the connection goes" : "the connection is back",
        run: Effect.sync(() => {
          on(name).online = !held.online;

          return "done";
        }),
      });

      if (start.address && held.online) {
        add({
          name: "signs in with the password",
          run: Effect.gen(function* () {
            yield* keeps(name, yield* signsIn("password"), Option.none());

            return "done";
          }),
        });
      }

      return steps;
    });

  /** The rules of ADR 0055 and ADR 0035 that `step` broke. */
  const broken = (step: Step, said: string, before: Seen, after: Seen): ReadonlyArray<string> => {
    const rules: Array<string> = [];
    const slipOf = (name: string | undefined) => world.slips.find((slip) => slip.name === name);

    for (const name of world.devices.keys()) {
      const had = before.held.get(name);
      const has = after.held.get(name);
      const made = step.makes === true && Option.contains(step.by, name);

      if (
        had !== undefined &&
        !had.card.replaced &&
        has?.slip !== had.slip &&
        !made &&
        !after.counts.includes(had.slip)
      ) {
        rules.push(`the ${name} forgot a card that waits and doesn't count`);
      }

      if (
        has?.card.replaced === true &&
        had?.card.replaced !== true &&
        after.opens.includes(has.slip)
      ) {
        rules.push(`the ${name} calls a card dead that opens the notebook`);
      }
    }

    const [counted] = before.counts;
    const [counts] = after.counts;

    if (counted !== undefined && counts === undefined) rules.push("no card counts any more");

    if (
      counted !== undefined &&
      counts !== counted &&
      (slipOf(counts)?.word ?? 0) < (slipOf(counted)?.word ?? 0)
    ) {
      rules.push("an older word took over from a card the student spoke for later");
    }

    if (
      !start.address &&
      counted !== undefined &&
      !after.signIn.includes(counted) &&
      step.typed === undefined
    ) {
      rules.push("a card took over the sign-in though nobody typed it");
    }

    const shown = Option.exists(step.by, (name) => after.held.get(name)?.slip === step.typed);

    if (
      step.typed !== undefined &&
      said === "done" &&
      !shown &&
      before.opens.includes(step.typed) &&
      !after.counts.includes(step.typed)
    ) {
      rules.push("a typed card doesn't count");
    }

    if (![...world.devices.values()].some((held) => newest(after, held)) && counts === undefined) {
      rules.push("nothing opens the notebook any more");
    }

    return rules;
  };

  /** What decides how it can go on. */
  const stateOf = Effect.fnUntraced(function* (seen: Seen) {
    const sessions = yield* sql<{ readonly id: string; readonly holds: string }>`
      select s.id, concat_ws(' ', s.way, s."createdAt" > (select due_at from key_renewal),
        exists (select 1 from pending_card where session_id = s.id),
        (select string_agg(kind::text, ',' order by id) from key_wrapper
          where created_by_session = s.id)) as holds
      from auth_session s where s."userId" = ${account}
    `;

    const devices = [...world.devices].map(([name, held]) => {
      const waits = seen.held.get(name);

      return [
        name,
        held.online,
        newest(seen, held),
        held.secrets.has("root-key"),
        held.secrets.has("pending-key"),
        sessions.find(({ id }) => id === held.session)?.holds,
        waits?.slip,
        held.secrets.get("pending-card")?.at(-1),
      ];
    });

    const words = world.slips.map(
      (slip) => world.slips.filter((each) => each.word < slip.word).length,
    );

    return yield* encodeState([
      devices,
      words,
      seen.opens,
      seen.counts,
      seen.signIn,
      seen.state.staged.length,
      seen.state.renewal,
    ]);
  }, Effect.orDie);

  const found = new Map<string, Broken>();
  let taken = 0;

  const walkOn: (
    left: number,
    path: ReadonlyArray<string>,
    before: Seen,
    known: Map<string, number>,
  ) => Effect.Effect<void, never, Running> = Effect.fnUntraced(
    function* (left, path, before, known) {
      const saved = copyOf(world);

      for (const step of stepsFor(before)) {
        yield* takenBack(
          Effect.gen(function* () {
            taken += 1;
            yield* pass(1);
            const said = yield* step.run;
            const spoken = world.slips.find(({ name }) => name === (step.typed ?? step.pressed));

            if (spoken !== undefined) {
              world.words += 1;
              spoken.word = world.words;
            }

            if (Option.isSome(step.by)) {
              yield* background(step.by.value);
              on(step.by.value).losesAnswer = false;
            }

            const after = yield* look;
            const steps = [...path, step.name];
            const rules = broken(step, said, before, after);

            for (const rule of rules) if (!found.has(rule)) found.set(rule, { rule, steps });
            const state = yield* stateOf(after);

            if (rules.length > 0 || left === 1 || (known.get(state) ?? 0) >= left - 1) return;
            known.set(state, left - 1);
            yield* walkOn(left - 1, steps, after, known);
          }),
        );
        world = copyOf(saved);
      }
    },
  );

  yield* takenBack(
    Effect.gen(function* () {
      yield* begins;
      const first = yield* look;
      const begun = copyOf(world);

      for (let length = 1; length <= depth; length += 1) {
        world = copyOf(begun);
        yield* walkOn(length, [], first, new Map());
      }
    }),
  );

  return { broken: [...found.values()], taken };
});
