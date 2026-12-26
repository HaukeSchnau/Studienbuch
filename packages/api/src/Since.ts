import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { Api } from "./Api.ts";

// Which errors and answers at `Api.path` the app one release back can read. The server deploys
// first, and a client can't decode a member it doesn't know (AGENTS.md, "Old clients"), as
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

const busy = {
  pr: 505,
  oldClients:
    "They read it as a defect, as they read the server's own before: the step fails, and the student presses again.",
} as const;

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
    "Dev.OtherSchool": { pr: 506, oldClients: "Never sent: they don't call `Dev.admit`." },
  },
  "Dev.admitToDemoSchool": {
    "Dev.Unavailable": "audited",
    "Dev.SignedOut": "audited",
    "Dev.UnknownSchool": "audited",
    "Dev.DemoAccount": "audited",
    "Dev.OtherSchool": {
      pr: 506,
      oldClients: "Never sent: they don't call `Dev.admitToDemoSchool`.",
    },
  },
  "Dev.lock": {
    "Dev.Unavailable": { pr: 420, oldClients: "Never sent: they don't call `Dev.lock`." },
    "Dev.SignedOut": { pr: 420, oldClients: "Never sent: they don't call `Dev.lock`." },
    "Dev.Persona": { pr: 420, oldClients: "Never sent: they don't call `Dev.lock`." },
  },
  "Dev.unlock": {
    "Dev.Unavailable": { pr: 420, oldClients: "Never sent: they don't call `Dev.unlock`." },
    "Dev.SignedOut": { pr: 420, oldClients: "Never sent: they don't call `Dev.unlock`." },
    "Dev.NotLocked": { pr: 420, oldClients: "Never sent: they don't call `Dev.unlock`." },
    "Dev.NotItsWay": { pr: 420, oldClients: "Never sent: they don't call `Dev.unlock`." },
  },
  "Dev.recordExit": {
    "Dev.Unavailable": { pr: 420, oldClients: "Never sent: they don't call `Dev.recordExit`." },
    "Dev.SignedOut": { pr: 420, oldClients: "Never sent: they don't call `Dev.recordExit`." },
    "Dev.UnknownSchool": { pr: 420, oldClients: "Never sent: they don't call `Dev.recordExit`." },
  },
  "Dev.cancelExit": {
    "Dev.Unavailable": { pr: 420, oldClients: "Never sent: they don't call `Dev.cancelExit`." },
    "Dev.SignedOut": { pr: 420, oldClients: "Never sent: they don't call `Dev.cancelExit`." },
    "Dev.UnknownSchool": { pr: 420, oldClients: "Never sent: they don't call `Dev.cancelExit`." },
  },
  "Dev.deleteSchool": {
    "Dev.Unavailable": { pr: 420, oldClients: "Never sent: they don't call `Dev.deleteSchool`." },
    "Dev.SignedOut": { pr: 420, oldClients: "Never sent: they don't call `Dev.deleteSchool`." },
    "Dev.UnknownSchool": { pr: 420, oldClients: "Never sent: they don't call `Dev.deleteSchool`." },
  },
  "Dev.lastMail": {
    "Dev.Unavailable": { pr: 465, oldClients: "Never sent: they don't call `Dev.lastMail`." },
    "Dev.SignedOut": { pr: 465, oldClients: "Never sent: they don't call `Dev.lastMail`." },
    "Dev.NoMail": { pr: 465, oldClients: "Never sent: they don't call `Dev.lastMail`." },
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
  "Demo.rootKey": { "Demo.SignedOut": "audited", "Demo.NotDemo": "audited", "Busy.TryAgain": busy },
  "Keys.state": { "Keys.SignedOut": "audited", "Busy.TryAgain": busy },
  "Keys.init": {
    "Keys.SignedOut": "audited",
    "Keys.ChainExists": "audited",
    "Keys.KeysLost": "audited",
    "Keys.Invalid": "audited",
    "Busy.TryAgain": busy,
  },
  "Keys.addWrapper": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Keys.NotFresh": "audited",
    "Busy.TryAgain": busy,
  },
  "Keys.newCard": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Keys.NotFresh": "audited",
    "Busy.TryAgain": busy,
  },
  "Keys.confirmCard": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Keys.NotFresh": {
      pr: 506,
      oldClients: "Never sent: only a card made with `confirms` gets it, which they don't send.",
    },
    "Busy.TryAgain": busy,
  },
  "Keys.fetchSeals": {
    "Keys.SignedOut": "audited",
    "Keys.TooManyAttempts": "audited",
    "Busy.TryAgain": busy,
  },
  "Keys.rotate": {
    "Keys.SignedOut": "audited",
    "Keys.Invalid": "audited",
    "Keys.Stale": "audited",
    "Busy.TryAgain": busy,
  },
  "Keys.rotateKept": {
    "Keys.SignedOut": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.Invalid": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.Stale": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Keys.NotFresh": { pr: 361, oldClients: "Never sent: they don't call `Keys.rotateKept`." },
    "Busy.TryAgain": busy,
  },
  "Keys.resend": {
    "Keys.SignedOut": { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
    "Busy.TryAgain": busy,
  },
  "Keys.ownSeal": { "Keys.SignedOut": "audited", "Busy.TryAgain": busy },
  "Access.redeem": {
    "Access.CodeUnavailable": "audited",
    "Access.RateLimited": "audited",
    "Busy.TryAgain": busy,
  },
  "Crash.report": {
    "Crash.RateLimited": { pr: 475, oldClients: "Never sent: they don't call `Crash.report`." },
  },
  "Photos.mine": {
    "Photos.SignedOut": { pr: 507, oldClients: "Never sent: they don't call `Photos.mine`." },
    "Busy.TryAgain": { pr: 507, oldClients: "Never sent: they don't call `Photos.mine`." },
  },
  "AccountDeletion.delete": {
    "AccountDeletion.SignedOut": "audited",
    "AccountDeletion.NotFresh": "audited",
    "AccountDeletion.DemoAccount": "audited",
    "Busy.TryAgain": busy,
  },
  "AccountDeletion.deleted": { "AccountDeletion.Unavailable": "audited" },
  "AccountDeletion.endedBy": { "AccountDeletion.Unavailable": "audited" },
  // No app before this question asks it.
  "AccountDeletion.whyEnded": { "AccountDeletion.Unavailable": "audited" },
  "Devices.list": { "Devices.SignedOut": "audited", "Busy.TryAgain": busy },
  "Devices.remove": {
    "Devices.SignedOut": "audited",
    "Devices.NotFresh": "audited",
    "Devices.NotFound": "audited",
    "Devices.DemoAccount": "audited",
    "Busy.TryAgain": busy,
  },
  "WaysIn.list": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Busy.TryAgain": busy,
  },
  "WaysIn.remove": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.NotFresh": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Invalid": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Stale": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Devices.DemoAccount": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.Gone": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.LastWayIn": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Busy.TryAgain": busy,
  },
  "WaysIn.removeKept": {
    "Keys.SignedOut": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.NotFresh": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Invalid": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Keys.Stale": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Devices.DemoAccount": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.Gone": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "WaysIn.LastWayIn": { pr: 327, oldClients: "Never sent: they don't call the WaysIn group." },
    "Busy.TryAgain": busy,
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

/** An answer's options: absent and `null` dropped, an array read as its elements, a tuple not. */
type Options<T> = T extends null | undefined
  ? never
  : T extends ReadonlyArray<infer Element>
    ? number extends T["length"]
      ? Options<Element>
      : never
    : T;

/**
 * A string literal, or a tagged member's tag: what a decoder refuses when it doesn't know it. An
 * Effect value such as a `DateTime` has a `_tag` too, but its symbol keys tell it from a plain
 * member, and its schema sends its own wire form.
 */
type MemberOf<T> = T extends string
  ? string extends T
    ? never
    : T
  : T extends { readonly _tag: infer Tag extends string }
    ? [Extract<keyof T, symbol>] extends [never]
      ? Tag
      : never
    : never;

type Position<Key extends string, T> = [MemberOf<Options<T>>] extends [never]
  ? never
  : { readonly key: Key; readonly members: MemberOf<Options<T>> };

type FieldPosition<Tag extends string, O> = O extends object
  ? {
      [Field in Exclude<keyof O, "_tag"> & string]-?: Position<`${Tag}.${Field}`, O[Field]>;
    }[Exclude<keyof O, "_tag"> & string]
  : never;

/** The encoded side, which an old client decodes: a stream's element, or the answer. */
type AnswerPosition<R> = R extends Requests
  ? Rpc.SuccessExitSchema<R>["Encoded"] extends infer Answer
    ? Position<R["_tag"], Answer> | FieldPosition<R["_tag"], Options<Answer>>
    : never
  : never;

type AnswerPositions = AnswerPosition<Requests>;

/**
 * Every string literal and tagged member's tag each RPC's answer can carry, of the answer itself by
 * `<rpc>` and of its top-level fields by `<rpc>.<field>`. A stream's elements count as its answer,
 * an array's as the array. Not covered: members nested deeper or in a tuple, record or `Option`,
 * and number literals. A new member needs an entry here, or this doesn't compile.
 */
export const answers = {
  "System.info.environment": {
    development: "audited",
    preview: "audited",
    beta: "audited",
    production: "audited",
  },
  "Keys.newCard": { added: "audited", staged: "audited" },
  "Keys.resend.outcomes": {
    applied: { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
    stale: { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
    fork: { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
    invalid: { pr: 361, oldClients: "Never sent: they don't call `Keys.resend`." },
  },
  "Access.redeem.kind": { student: "audited" },
  "AccountDeletion.endedBy": { accountDeleted: "audited", deviceRemoved: "audited" },
  "AccountDeletion.whyEnded.ending": { accountDeleted: "audited", deviceRemoved: "audited" },
} as const satisfies {
  readonly [Key in AnswerPositions["key"]]: {
    readonly [Name in Extract<AnswerPositions, { readonly key: Key }>["members"]]: Member;
  };
};
