import { useAtomValue } from "@effect/atom-react";
import { AccountKey, CryptoSuite, SealedRow, SpaceKey, Wrapper } from "@stu/e2ee";
import { Vectors } from "@stu/e2ee/vectors";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useIsFocused } from "expo-router";

import { Logging } from "../../infra/telemetry/Logging.ts";

// On every start, the device computes every vector of packages/e2ee with its own crypto stack
// (quick-crypto on iOS and Android, the browser's WebCrypto on the web), then times the operations
// whose cost a student would feel.

export * as CryptoSelfTest from "./CryptoSelfTest.ts";

export interface Outcome {
  readonly name: string;
  readonly status: "passed" | "failed" | "unsupported";
  /** What passed, or why not. */
  readonly detail: string;
  readonly duration: Duration.Duration;
}

const milliseconds = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });

const reason = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);

  return error instanceof Error ? error.message : String(error);
};

/**
 * Gives the device a turn, so a tap or the back button answers while the test runs. It takes a timer:
 * React Native's `setImmediate`, which Effect's own yields use, runs before the next event.
 */
const pause = Effect.sleep("1 millis");

/** How long rows are worked on before a pause. */
const turn = 50;

/** Runs `step` for each item with pauses in between: the results, and the time without the pauses. */
const inTurns = Effect.fnUntraced(function* <A, B, E, R>(
  items: ReadonlyArray<A>,
  step: (item: A) => Effect.Effect<B, E, R>,
) {
  const results: Array<B> = [];
  let worked = 0;
  let paused = 0;

  for (const item of items) {
    const [duration, result] = yield* Effect.timed(step(item));

    results.push(result);
    worked += Duration.toMillis(duration);

    if (worked - paused >= turn) {
      paused = worked;
      yield* pause;
    }
  }

  return { results, duration: Duration.millis(worked) };
});

/** Prepares with `setup`, then times `measured` alone and describes the result. */
const timing = <S, E>(
  name: string,
  setup: Effect.Effect<S, E, CryptoSuite.Service>,
  measured: (prepared: S) => Effect.Effect<unknown, E, CryptoSuite.Service>,
  describe: (duration: Duration.Duration) => string,
) =>
  outcomeOf(
    name,
    Effect.flatMap(setup, (prepared) =>
      Effect.map(Effect.timed(measured(prepared)), ([duration]) => duration),
    ),
    describe,
  );

/** What a check that ends in its own time comes to. */
const outcomeOf = <E>(
  name: string,
  timed: Effect.Effect<Duration.Duration, E, CryptoSuite.Service>,
  describe: (duration: Duration.Duration) => string,
) =>
  timed.pipe(
    Effect.provide(CryptoSuite.layer),
    Effect.exit,
    Effect.map((exit): Outcome =>
      Exit.isSuccess(exit)
        ? { name, status: "passed", detail: describe(exit.value), duration: exit.value }
        : { name, status: "failed", detail: reason(exit.cause), duration: Duration.zero },
    ),
  );

const randomness = timing(
  "Zufallszahlen",
  Effect.void,
  Effect.fnUntraced(function* () {
    const suite = yield* CryptoSuite.Service;
    const first = yield* suite.randomBytes(32);
    const second = yield* suite.randomBytes(32);

    if (first.every((byte, index) => byte === second[index])) {
      return yield* Effect.die(new Error("Zwei Ziehungen sind gleich"));
    }
  }),
  () => "Zwei Ziehungen à 32 Byte unterscheiden sich",
);

const rowCount = 1000;
const key = Redacted.make(new Uint8Array(32).fill(1));

const sealedRows = inTurns(
  Array.from({ length: rowCount }, (_, index) => index),
  (index) => {
    const row = {
      space: "selbsttest",
      id: `row-${index}`,
      table: "Homework",
      json: `{"courseId":"course-ma23","dueOn":"2026-11-02","title":"Aufgabe ${index}"}`,
    };

    return Effect.map(SealedRow.seal(row, "konto", 0, key), (sealed) => ({ row, sealed }));
  },
);

const openRows = outcomeOf(
  "1.000 Zeilen öffnen",
  Effect.gen(function* () {
    const { results } = yield* sealedRows;

    const opened = yield* inTurns(results, ({ row, sealed }) =>
      SealedRow.open(row, sealed.envelope, sealed.ct, key),
    );

    return opened.duration;
  }),
  (duration) => `${milliseconds.format(Duration.toMillis(duration) / rowCount)} ms je Zeile`,
);

const account = Effect.gen(function* () {
  const keys = yield* AccountKey.generate("konto", 0);

  return { keys, record: yield* AccountKey.record(keys, "first") };
});

const epochKey = { epoch: 0, key };

const sealBox = timing(
  "Schlüsselbox versiegeln",
  account,
  ({ keys, record }) => SpaceKey.box("selbsttest", [epochKey], record, keys),
  () => "X-Wing, HKDF, AES-GCM und Ed25519",
);

const openBox = timing(
  "Schlüsselbox öffnen",
  Effect.gen(function* () {
    const { keys, record } = yield* account;
    const box = yield* SpaceKey.box("selbsttest", [epochKey], record, keys);

    return { keys, record, box };
  }),
  ({ keys, record, box }) => SpaceKey.openBox(box, "selbsttest", keys, record),
  () => "Signatur geprüft, X-Wing entkapselt",
);

const code = Redacted.make(new Uint8Array(16).fill(7));
const card = { id: "karte", kind: "code", place: "card", credentialId: "" } as const;

const recover = timing(
  "Mit der Notfallkarte entsperren",
  Effect.gen(function* () {
    const { keys, record } = yield* account;
    const { statement, seal } = yield* Wrapper.create(card, code, keys);

    return { record, statement, seal };
  }),
  ({ record, statement, seal }) =>
    Wrapper.recover("code", code, "konto", statement, seal, [record]),
  () => "Anker, Kette, Bestätigung und Schlüssel geprüft",
);

const vectors = Effect.map(Vectors.run(pause), (outcomes) =>
  outcomes.map(({ title, status, detail, duration }): Outcome => ({
    name: title,
    status,
    detail,
    duration,
  })),
);

/** Every check and timing, one after another so each one's time is its own. */
export const run = Effect.gen(function* () {
  const first = yield* randomness;
  const checked = yield* vectors;
  const checks = [openRows, sealBox, openBox, recover];

  const timed = yield* Effect.forEach(
    checks,
    Effect.tap(() => pause),
    { concurrency: 1 },
  );

  return [first, ...checked, ...timed];
});

/** The outcomes of this start's last whole run. `None` checks again. */
export const finished = Atom.make(Option.none<ReadonlyArray<Outcome>>()).pipe(Atom.keepAlive);

/** The finished run, or one that runs while something reads it and starts over when that stops. */
export const outcomes = Logging.runtime.atom((get) =>
  Option.match(get(finished), {
    onSome: Effect.succeed,
    onNone: () => Effect.tap(run, (all) => Effect.sync(() => get.set(finished, Option.some(all)))),
  }),
);

const unread = Atom.make((get) =>
  Option.match(get(finished), {
    onSome: (all) => AsyncResult.success(all),
    onNone: () => AsyncResult.initial(),
  }),
);

/** The self-test on a screen. It runs only while that screen is in front. */
export const useOutcomes = (): AsyncResult.AsyncResult<ReadonlyArray<Outcome>> =>
  useAtomValue(useIsFocused() ? outcomes : unread);
