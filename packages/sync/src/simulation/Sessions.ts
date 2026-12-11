/**
 * The devices' sessions, as the server's session store holds them. A device signs out, which ends
 * its session everywhere, and signs in again with a new one. A session can also end as a push
 * arrives, as at its expiry: the server closes the connection with 4401 and turns its token away.
 */
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Ports as ClientPorts } from "../client/Ports.ts";
import { Ports } from "../server/Ports.ts";
import { Network } from "./Network.ts";

export * as Sessions from "./Sessions.ts";

const expiresAt = DateTime.makeUnsafe("2100-01-01T00:00:00Z");

/** The session a token's text names. */
const sessionId = (token: string) => token.replace(/^token-/u, "session-");

/** `accounts` holds each device's account, by the device's id. */
export const make = Effect.fnUntraced(function* (accounts: ReadonlyMap<string, string>) {
  const ids = [...accounts.keys()];
  const revocations = yield* PubSub.unbounded<string>();
  /** The tokens the server no longer takes. */
  const ended = new Set<string>();
  /** The devices whose session ends once their next push reaches the server. */
  const endOnPush = new Set<string>();
  const events: Array<string> = [];

  const signIns = new Map(ids.map((id) => [id, 1]));

  const tokens = new Map(
    yield* Effect.forEach(
      ids,
      (id) =>
        Redacted.make(`token-${id}-1`).pipe(
          Option.some,
          SubscriptionRef.make,
          Effect.map((ref) => [id, ref] as const),
        ),
      { concurrency: 1 },
    ),
  );

  const tokenOf = (id: string) => {
    const ref = tokens.get(id);

    return ref === undefined ? Effect.die(`No session for ${id}`) : Effect.succeed(ref);
  };

  /** What the server resolves the device's token to. */
  const resolved = (id: string, token: string): Ports.ResolvedSession => ({
    accountId: accounts.get(id) ?? "",
    sessionId: sessionId(token),
    expiresAt,
  });

  /** The server ends the session of `token`, which closes its connections with 4401. */
  const end = (token: Redacted.Redacted) => {
    const text = Redacted.value(token);

    if (ended.has(text)) return Effect.void;
    ended.add(text);

    return Effect.asVoid(PubSub.publish(revocations, sessionId(text)));
  };

  return {
    /** What the server's `SessionResolver` hears of sessions ending. */
    resolver: Ports.SessionResolver.of({
      resolve: () => Effect.succeedNone,
      revoked: Stream.fromPubSub(revocations),
    }),

    /** The device's own `Session`: the token it holds, and its end when the server says so. */
    client: (id: string) =>
      Layer.effect(
        ClientPorts.Session,
        Effect.map(tokenOf(id), (ref) =>
          ClientPorts.Session.of({
            accountId: accounts.get(id) ?? "",
            token: SubscriptionRef.get(ref),
            changes: SubscriptionRef.changes(ref),
            ended: (token) =>
              SubscriptionRef.update(ref, (held) =>
                Option.exists(held, (each) => Redacted.value(each) === Redacted.value(token))
                  ? Option.none()
                  : held,
              ),
          }),
        ),
      ),

    /** `transport`, connecting as the token's session, which a token the server ended can't. */
    transport: (id: string, network: Network.Network): ClientPorts.Transport["Service"] => ({
      connect: (token) =>
        Effect.suspend(() =>
          ended.has(Redacted.value(token))
            ? Effect.fail(ClientPorts.ConnectFailed.make({ reason: "session-ended" }))
            : network
                .transport({ id, session: resolved(id, Redacted.value(token)) })
                .connect(token),
        ),
    }),

    /** The session the device holds now, `None` while signed out. */
    current: (id: string) =>
      Effect.map(
        Effect.flatMap(tokenOf(id), SubscriptionRef.get),
        Option.flatMap((token) =>
          ended.has(Redacted.value(token))
            ? Option.none()
            : Option.some(resolved(id, Redacted.value(token))),
        ),
      ),

    /** Signs the device out, which ends its session. `false` when it was signed out already. */
    signOut: Effect.fn("Sessions.signOut")(function* (id: string) {
      const ref = yield* tokenOf(id);
      const held = yield* SubscriptionRef.getAndSet(ref, Option.none());

      if (Option.isNone(held)) return false;
      yield* end(held.value);

      return true;
    }),

    /** Signs the device in with a new session. `false` when it holds one the server takes. */
    signIn: Effect.fn("Sessions.signIn")(function* (id: string) {
      const ref = yield* tokenOf(id);

      const held = yield* SubscriptionRef.get(ref);

      // A token the server ended is as good as none, though the device hasn't heard yet.
      if (Option.exists(held, (token) => !ended.has(Redacted.value(token)))) return false;
      const next = (signIns.get(id) ?? 1) + 1;
      signIns.set(id, next);
      yield* SubscriptionRef.set(ref, Option.some(Redacted.make(`token-${id}-${next}`)));

      return true;
    }),

    /** Ends the device's session once its next push reaches the server. */
    endOnPush: (id: string) =>
      Effect.sync(() => {
        endOnPush.add(id);
      }),

    /** Takes back an `endOnPush` that hasn't fired. */
    disarm: (id: string) =>
      Effect.sync(() => {
        endOnPush.delete(id);
      }),

    /** Ends a session armed with `endOnPush` when `frame` is its device's push. */
    observe: Effect.fnUntraced(function* (frame: Network.Frame) {
      // Runs for every frame, so it carries no span.
      if (frame.direction !== "up" || !endOnPush.has(frame.device)) return;
      const [push] = Network.pushRequests(frame.data);
      const ref = tokens.get(frame.device);

      if (push === undefined || ref === undefined) return;
      endOnPush.delete(frame.device);
      const held = yield* SubscriptionRef.get(ref);

      if (Option.isNone(held)) return;
      yield* end(held.value);
      events.push(`${frame.device} session ended as push request ${push.id} arrived`);
    }),

    /** What happened to sessions since the last call, for the trace. */
    events: Effect.sync(() => events.splice(0)),
  };
});

export type Sessions = Effect.Success<ReturnType<typeof make>>;
