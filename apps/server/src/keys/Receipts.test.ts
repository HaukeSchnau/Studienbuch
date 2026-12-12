import { describe, expect, it } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Receipts } from "./Receipts.ts";

const before = "the secret before the rotation, 32+ characters";
const after = "the secret after the rotation, also 32+ characters";

/** The receipts of a server under `env`'s secrets. */
const server = (env: Record<string, string>) =>
  Receipts.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))));

const sign = (renewal: { readonly rotation: Keys.Rotation; readonly ended: Keys.Ended }) =>
  Effect.flatMap(Receipts.Service, (receipts) => receipts.sign(renewal));

const check = (kept: Keys.Kept) =>
  Effect.flatMap(Receipts.Service, (receipts) => receipts.check(kept));

describe("Receipts", () => {
  // An operator rotates `AUTH_SECRET` in an incident. A renewal taken before still goes again after
  // a restore while the previous secret counts, which must cover the 35 days devices keep it.
  it.effect("checks a receipt of the current secret, or the previous one until its day", () =>
    Effect.gen(function* () {
      const keys = yield* AccountKey.derive(Redacted.make(new Uint8Array(32).fill(3)), "lena", 1);

      const rotation = Keys.Rotation.make({
        record: yield* AccountKey.record(keys, "first"),
        wrappers: [],
        boxes: [],
      });

      const ended = Keys.Ended.make({ sessions: ["hash"], passkeys: ["pk"], card: "lena-card" });

      const receipt = yield* sign({ rotation, ended }).pipe(
        Effect.provide(server({ AUTH_SECRET: before })),
      );

      const kept = Keys.Kept.make({ rotation, ended, receipt });

      const changed = Keys.Kept.make({
        rotation,
        ended: Keys.Ended.make({ sessions: [], passkeys: [] }),
        receipt,
      });

      const rotated = (until: string) =>
        server({
          AUTH_SECRET: after,
          AUTH_SECRET_PREVIOUS: before,
          AUTH_SECRET_PREVIOUS_UNTIL: until,
        });

      expect({
        same: yield* check(kept).pipe(Effect.provide(server({ AUTH_SECRET: before }))),
        changed: yield* check(changed).pipe(Effect.provide(server({ AUTH_SECRET: before }))),
        // The test clock starts on 1 January 1970.
        previous: yield* check(kept).pipe(Effect.provide(rotated("1970-02-01"))),
        expired: yield* check(kept).pipe(Effect.provide(rotated("1969-12-31"))),
        other: yield* check(kept).pipe(Effect.provide(server({ AUTH_SECRET: after }))),
      }).toEqual({ same: true, changed: false, previous: true, expired: false, other: false });
    }).pipe(Effect.provide(TestCrypto.layer("Receipts.test"))),
  );
});
