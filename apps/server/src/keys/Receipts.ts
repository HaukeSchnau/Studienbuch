/**
 * The server's receipt of a renewal it took (`Keys.Kept`): an HMAC over its canonical JSON, keyed
 * from `AUTH_SECRET` with its own label. The secret lives outside the database, so a restore keeps
 * it (ADR 0046). `AUTH_SECRET_PREVIOUS_UNTIL` must cover the 35 days devices keep receipts.
 */
// Effect's Crypto has no HMAC.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeCrypto from "node:crypto";
import { Keys } from "@stu/api/Keys";
import { CanonicalJson } from "@stu/sync";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Deletion } from "../account/Deletion.ts";

export * as Receipts from "./Receipts.ts";

const Receipted = Schema.Struct({ rotation: Keys.Rotation, ended: Keys.Ended });

const encodeReceipted = Schema.encodeEffect(Schema.toCodecJson(Receipted));

/** The label that keeps the receipt key apart from every other use of `AUTH_SECRET`. */
const label = "studienbuch key receipt v1";

const keyOf = (secret: Redacted.Redacted) =>
  NodeCrypto.createHmac("sha256", Redacted.value(secret)).update(label).digest();

export class Service extends Context.Service<
  Service,
  {
    /** The receipt of a renewal the server takes now. */
    readonly sign: (renewal: typeof Receipted.Type) => Effect.Effect<string>;
    /** Whether `kept` carries a receipt the current or the previous secret made. */
    readonly check: (kept: Keys.Kept) => Effect.Effect<boolean>;
  }
>()("@stu/server/keys/Receipts/Service") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const current = keyOf(yield* Config.Redacted("AUTH_SECRET"));

    const previous = Option.map(yield* Deletion.previousSecret, ({ secret, until }) => ({
      key: keyOf(secret),
      until,
    }));

    // A renewal the server built itself encodes, so a failure is a defect.
    const digest = Effect.fnUntraced(function* (key: Buffer, renewal: typeof Receipted.Type) {
      const text = yield* Effect.fromResult(CanonicalJson.encode(yield* encodeReceipted(renewal)));

      return NodeCrypto.createHmac("sha256", key).update(text).digest("base64url");
    }, Effect.orDie);

    const matches = (expected: string, receipt: string) =>
      expected.length === receipt.length &&
      NodeCrypto.timingSafeEqual(Buffer.from(expected), Buffer.from(receipt));

    return Service.of({
      sign: (renewal) => digest(current, renewal),
      check: Effect.fnUntraced(function* (kept) {
        const renewal = { rotation: kept.rotation, ended: kept.ended };

        if (matches(yield* digest(current, renewal), kept.receipt)) return true;
        const now = yield* Clock.currentTimeMillis;
        const old = Option.filter(previous, ({ until }) => now < until.getTime());

        return Option.isSome(old) && matches(yield* digest(old.value.key, renewal), kept.receipt);
      }),
    });
  }),
);
