import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { Api } from "./Api.ts";

// Which errors at `Api.path` the app one release back can read. The server deploys first, and a
// client can't decode an error member it doesn't know (AGENTS.md, "Old clients"), as
// `Protocol.since` guards for sync. These requests carry no client version, so the server can't
// answer an old client otherwise, and each entry records what such a client does instead.

export * as Since from "./Since.ts";

/**
 * When the server first sent a member, and what the app before that does when it gets it.
 * `"audited"`: the app at 189a35a9 decodes it already, the oldest JavaScript a phone could still
 * run on 12.12.2026 (old-clients audit).
 */
type Member = "audited" | { readonly pr: number; readonly oldClients: string };

type Requests = RpcGroup.Rpcs<typeof Api.Rpcs>;

type TagOf<E> = E extends { readonly _tag: infer Tag extends string } ? Tag : never;

/**
 * Each top-level field of an error whose type is a union of string literals, perhaps optional or
 * nullable, as `<tag>.<field>`. A literal nested deeper isn't covered.
 */
type LiteralField<E> = E extends { readonly _tag: infer Tag extends string }
  ? {
      [Field in Exclude<keyof E, "_tag"> & string]: Exclude<
        E[Field],
        null | undefined
      > extends string
        ? string extends Exclude<E[Field], null | undefined>
          ? never
          : {
              readonly key: `${Tag}.${Field}`;
              readonly literals: Exclude<E[Field], null | undefined>;
            }
        : never;
    }[Exclude<keyof E, "_tag"> & string]
  : never;

/**
 * Every error member each RPC can answer, by tag, its middleware's and its stream's included. A
 * member an RPC didn't answer before needs an entry here, or this doesn't compile.
 */
export const errors = {
  "Mail.captured": { "Mail.NotCaptured": "audited" },
  // Only the E2E tests call the Dev group, from the same commit as the server.
  "Dev.createSchool": { "Dev.Unavailable": "audited", "Dev.SignedOut": "audited" },
  "Dev.admit": {
    "Dev.Unavailable": "audited",
    "Dev.SignedOut": "audited",
    "Dev.UnknownSchool": "audited",
    "Dev.DemoAccount": "audited",
  },
  "Dev.admitToDemoSchool": {
    "Dev.Unavailable": "audited",
    "Dev.SignedOut": "audited",
    "Dev.UnknownSchool": "audited",
    "Dev.DemoAccount": "audited",
  },
  "Demo.signIn": {
    "Demo.Unavailable": "audited",
    "Demo.NotSeeded": "audited",
    "Demo.Locked": {
      pr: 341,
      oldClients:
        "Tapping a locked persona shows nothing. Development and preview servers only, while an operator locks a persona.",
    },
  },
  "Demo.rootKey": { "Demo.SignedOut": "audited", "Demo.NotDemo": "audited" },
  "Keys.state": { "Keys.SignedOut": "audited" },
  "Keys.init": {
    "Keys.SignedOut": "audited",
    "Keys.ChainExists": "audited",
    "Keys.KeysLost": "audited",
    "Keys.Invalid": "audited",
  },
  "Keys.addWrapper": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Keys.NotFresh": "audited",
  },
  "Keys.newCard": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Keys.NotFresh": "audited",
  },
  "Keys.confirmCard": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
  },
  "Keys.fetchSeals": { "Keys.SignedOut": "audited", "Keys.TooManyAttempts": "audited" },
  "Keys.rotate": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
  },
  "Keys.rotateKept": {
    "Keys.SignedOut": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.Invalid": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.Stale": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.NotFresh": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
  },
  "Keys.resend": {
    "Keys.SignedOut": { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
  },
  "Keys.ownSeal": { "Keys.SignedOut": "audited" },
  "Access.redeem": { "Access.CodeUnavailable": "audited", "Access.RateLimited": "audited" },
  "AccountDeletion.delete": {
    "AccountDeletion.SignedOut": "audited",
    "AccountDeletion.NotFresh": "audited",
    "AccountDeletion.DemoAccount": "audited",
  },
  "AccountDeletion.deleted": { "AccountDeletion.Unavailable": "audited" },
  "AccountDeletion.endedBy": { "AccountDeletion.Unavailable": "audited" },
  "Devices.list": { "Devices.SignedOut": "audited" },
  "Devices.remove": {
    "Devices.SignedOut": "audited",
    "Devices.NotFresh": "audited",
    "Devices.NotFound": "audited",
    "Devices.DemoAccount": "audited",
  },
  "WaysIn.list": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
  },
  "WaysIn.remove": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.NotFresh": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Invalid": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Stale": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Devices.DemoAccount": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.Gone": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.LastWayIn": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
  },
  "WaysIn.removeKept": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.NotFresh": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Invalid": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Stale": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Devices.DemoAccount": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.Gone": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.LastWayIn": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
  },
} as const satisfies {
  readonly [R in Requests as [Rpc.ErrorExit<R>] extends [never] ? never : R["_tag"]]: {
    readonly [Tag in TagOf<Rpc.ErrorExit<R>>]: Member;
  };
};

/**
 * Every literal of each error field typed as a union of string literals, by `<tag>.<field>`. An
 * old client fails to decode the error when it carries a literal it doesn't know. A new literal
 * needs an entry here, or this doesn't compile.
 */
export const literals = {
  "Demo.NotSeeded.persona": { lena: "audited", tom: "audited", mia: "audited" },
  "Keys.Invalid.reason": {
    record: "audited",
    statement: "audited",
    seal: "audited",
    id: "audited",
    limit: "audited",
    unstaged: "audited",
    box: "audited",
    removal: {
      pr: 327,
      oldClients: "Never sent: only the WaysIn group sends it, which they don't call.",
    },
  },
} as const satisfies {
  readonly [Field in LiteralField<Rpc.ErrorExit<Requests>> as Field["key"]]: {
    readonly [Literal in Field["literals"]]: Member;
  };
};
