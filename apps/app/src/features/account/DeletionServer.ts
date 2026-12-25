import type { AccountDeletion } from "@stu/api/AccountDeletion";
import type { Busy } from "@stu/api/Busy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

// The `AccountDeletion` RPC group with the token each call names: the session's own for "Konto
// löschen", and an ended session's to ask why it ended. `AccountState` calls it over HTTP; tests
// answer from memory.

export * as DeletionServer from "./DeletionServer.ts";

/** The server didn't answer: the device is offline, or the server or its database is down. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()("DeletionServer.Unreachable", {}) {}

/**
 * Why a session ended that leaves its device nothing to keep: `AccountDeletion.Ending`, or a deletion
 * because Studienbuch ended at the account's school. `perhapsSchoolEnded` is a deletion by a server
 * that didn't note which, so the device's own rows decide (`AccountState.wipeOf`).
 */
export type Ending = AccountDeletion.Ending | "schoolEnded" | "perhapsSchoolEnded";

export class Service extends Context.Service<
  Service,
  {
    readonly delete: (
      token: Redacted.Redacted,
    ) => Effect.Effect<
      void,
      | Unreachable
      | Busy.TryAgain
      | AccountDeletion.SignedOut
      | AccountDeletion.NotFresh
      | AccountDeletion.DemoAccount
    >;
    /** Why the token's session ended, if a deletion or a removal ended it. */
    readonly endedBy: (
      token: Redacted.Redacted,
    ) => Effect.Effect<Option.Option<Ending>, Unreachable>;
  }
>()("@stu/app/features/account/DeletionServer/Service") {}

type Client = RpcClient.RpcClient<
  RpcGroup.Rpcs<typeof AccountDeletion.Rpcs>,
  RpcClientError.RpcClientError
>;

const bearer = (token: Redacted.Redacted) => ({
  headers: { authorization: `Bearer ${Redacted.value(token)}` },
});

const unreachable = Effect.fail(Unreachable.make());

const endingOf = ({ ending, schoolEnded }: typeof AccountDeletion.WhyEnded.Type): Ending =>
  ending === "deviceRemoved" || schoolEnded === false
    ? ending
    : schoolEnded === true
      ? "schoolEnded"
      : "perhapsSchoolEnded";

/** `Service` through `client`. */
export const over = (client: Client) =>
  Service.of({
    delete: (token) =>
      client["AccountDeletion.delete"](undefined, bearer(token)).pipe(
        Effect.catchTags({ RpcClientError: () => unreachable }),
      ),
    endedBy: (token) => {
      // The release before `whyEnded` says why a session ended, and not whether it was the school.
      const before = Effect.map(
        client["AccountDeletion.endedBy"](undefined, bearer(token)),
        (ending) => (ending === null ? null : { ending, schoolEnded: null }),
      );

      return client["AccountDeletion.whyEnded"](undefined, bearer(token)).pipe(
        Effect.catchDefect((defect) =>
          String(defect).includes("Unknown request tag") ? before : Effect.die(defect),
        ),
        Effect.map((why) => Option.map(Option.fromNullishOr(why), endingOf)),
        Effect.catchTags({
          RpcClientError: () => unreachable,
          "AccountDeletion.Unavailable": () => unreachable,
        }),
        // A server that fails gave no answer, and a wrong one wipes the student's only copy.
        Effect.catchDefect(() => unreachable),
      );
    },
  });
