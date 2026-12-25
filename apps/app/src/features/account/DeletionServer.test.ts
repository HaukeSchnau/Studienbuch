import { expect, it } from "@effect/vitest";
import { AccountDeletion } from "@stu/api/AccountDeletion";
import { Busy } from "@stu/api/Busy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcTest from "effect/rpc/RpcTest";

import { DeletionServer } from "./DeletionServer.ts";

type Why = typeof AccountDeletion.WhyEnded.Type | null;

/** What the device hears from a server that answers `whyEnded` so, and `endedBy` as older ones do. */
const heard = (
  whyEnded: Effect.Effect<Why, AccountDeletion.Unavailable>,
  endedBy: Effect.Effect<AccountDeletion.Ending | null> = Effect.succeed("accountDeleted"),
) =>
  RpcTest.makeClient(AccountDeletion.Rpcs).pipe(
    Effect.flatMap((client) => DeletionServer.over(client).endedBy(Redacted.make("token"))),
    Effect.result,
    Effect.map((result) => (result._tag === "Success" ? result.success : result.failure._tag)),
    Effect.provide([
      Layer.succeed(Busy.Answer, (effect) => effect),
      AccountDeletion.Rpcs.toLayer({
        "AccountDeletion.delete": () => Effect.void,
        "AccountDeletion.deleted": () => Effect.die("only the release before endedBy asks"),
        "AccountDeletion.endedBy": () => endedBy,
        "AccountDeletion.whyEnded": () => whyEnded,
      }),
    ]),
    Effect.scoped,
  );

const deleted = (schoolEnded: boolean | null) =>
  Effect.succeed({ ending: "accountDeleted", schoolEnded } as const);

const unknown = Effect.die("Unknown request tag: AccountDeletion.whyEnded");

// A wrong answer wipes the student's only copy. A server that fails is asked again, and one from
// before the question, or a deletion it didn't note, leaves the answer to the device's own rows.
it.effect("the device hears why its session ended, and never a guess", () =>
  Effect.gen(function* () {
    expect({
      exit: yield* heard(deleted(true)),
      ownDeletion: yield* heard(deleted(false)),
      notNoted: yield* heard(deleted(null)),
      removed: yield* heard(Effect.succeed({ ending: "deviceRemoved", schoolEnded: false })),
      expired: yield* heard(Effect.succeed(null)),
      olderServer: yield* heard(unknown),
      olderServerRemoved: yield* heard(unknown, Effect.succeed("deviceRemoved")),
      olderServerExpired: yield* heard(unknown, Effect.succeed(null)),
      databaseDown: yield* heard(Effect.fail(AccountDeletion.Unavailable.make())),
      crashed: yield* heard(Effect.die("a bug in the server")),
      olderServerCrashed: yield* heard(unknown, Effect.die("a bug in the server")),
    }).toEqual({
      exit: Option.some("schoolEnded"),
      ownDeletion: Option.some("accountDeleted"),
      notNoted: Option.some("perhapsSchoolEnded"),
      removed: Option.some("deviceRemoved"),
      expired: Option.none(),
      olderServer: Option.some("perhapsSchoolEnded"),
      olderServerRemoved: Option.some("deviceRemoved"),
      olderServerExpired: Option.none(),
      databaseDown: "DeletionServer.Unreachable",
      crashed: "DeletionServer.Unreachable",
      olderServerCrashed: "DeletionServer.Unreachable",
    });
  }),
);
