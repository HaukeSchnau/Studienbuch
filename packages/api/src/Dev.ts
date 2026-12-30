import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Mail } from "./Mail.ts";

// Shortcuts for the Sync Lab and E2E runs, such as a fresh school, the console's lock and the last
// mail to an address. Every server has them, and only development and preview servers answer, to a
// signed-in account. Ids are plain strings, so the console's bundle stays free of the domain.

export * as Dev from "./Dev.ts";

/**
 * The demo school's access code on development and preview servers, which anyone may sign up
 * with. Beta and production have no such code.
 */
export const demoSchoolCode = "DEM0-0000-0000-0000";

/** A school that `Dev.createSchool` made, with today's term and the courses it offers there. */
export class School extends Schema.Class<School, { readonly brand: unique symbol }>("Dev.School")({
  id: Schema.String,
  termId: Schema.String,
  courseIds: Schema.Array(Schema.String),
  /** Signs up any number of students. `Dev.admit` chooses courses for an account. */
  code: Schema.String,
}) {}

/** The caller's notebook at the school. */
export class Admission extends Schema.Class<Admission, { readonly brand: unique symbol }>(
  "Dev.Admission",
)({
  notebook: Schema.String,
}) {}

/** The caller's account, which `Dev.lock` locked. */
export class Locked extends Schema.Class<Locked, { readonly brand: unique symbol }>("Dev.Locked")({
  account: Schema.String,
}) {}

/** A way in `Dev.unlock` may admit alone, as `accounts unlock --only` does. */
export const Way = Schema.Literals(["card", "password"]);

/** The server is no development or preview server. */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Dev.Unavailable", {}) {}

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "Dev.SignedOut",
  {},
) {}

export class UnknownSchool extends Schema.TaggedError<
  UnknownSchool,
  { readonly brand: unique symbol }
>()("Dev.UnknownSchool", { school: Schema.String }) {}

/** The account has no lock that `Dev.lock` made. An operator's lock stays the operator's. */
export class NotLocked extends Schema.TaggedError<NotLocked, { readonly brand: unique symbol }>()(
  "Dev.NotLocked",
  {},
) {}

/** The account can't sign in the way `Dev.unlock` names, so nothing changed. */
export class NotItsWay extends Schema.TaggedError<NotItsWay, { readonly brand: unique symbol }>()(
  "Dev.NotItsWay",
  {},
) {}

/** The caller signed in as a demo persona, whose lock would stop every other run. */
export class Persona extends Schema.TaggedError<Persona, { readonly brand: unique symbol }>()(
  "Dev.Persona",
  {},
) {}

/** The caller signed in as a demo persona, which gets into the demo school only. */
export class DemoAccount extends Schema.TaggedError<
  DemoAccount,
  { readonly brand: unique symbol }
>()("Dev.DemoAccount", { school: Schema.String }) {}

/** The caller is at another school, and an account is at one school at a time. */
export class OtherSchool extends Schema.TaggedError<
  OtherSchool,
  { readonly brand: unique symbol }
>()("Dev.OtherSchool", { school: Schema.String }) {}

/** The server kept no mail to the address, or sends its mail instead of keeping it. */
export class NoMail extends Schema.TaggedError<NoMail, { readonly brand: unique symbol }>()(
  "Dev.NoMail",
  {},
) {}

export const Rpcs = RpcGroup.make(
  /** A new school on each call, so runs never share one. */
  Rpc.make("Dev.createSchool", {
    /** With `lessons`, each course is taught on every weekday of this school week and the one before. */
    payload: { lessons: Schema.Boolean },
    success: School,
    error: Schema.Union([Unavailable, SignedOut]),
  }),
  /**
   * Admits the caller to the school with a notebook there, choosing every course the school
   * offers today to grade level 11. A second call answers the same notebook and changes nothing.
   */
  Rpc.make("Dev.admit", {
    payload: { school: Schema.String },
    success: Admission,
    error: Schema.Union([Unavailable, SignedOut, UnknownSchool, DemoAccount, OtherSchool]),
  }),
  /**
   * "Der Demo-Schule beitreten": admits the caller to the demo school as `Dev.admit` does, with a
   * notebook of its own and Lena's courses. `UnknownSchool` until the demo school is seeded.
   */
  Rpc.make("Dev.admitToDemoSchool", {
    success: Admission,
    error: Schema.Union([Unavailable, SignedOut, UnknownSchool, DemoAccount, OtherSchool]),
  }),
  /**
   * Locks the caller's account as `accounts lock` does, which ends the session this call came in
   * with. Answers the account, which `Dev.unlock` then takes from another session.
   */
  Rpc.make("Dev.lock", {
    success: Locked,
    error: Schema.Union([Unavailable, SignedOut, Persona]),
  }),
  /**
   * Ends a lock `Dev.lock` made, as `accounts unlock` does, or with `only` admits that way in
   * alone. Any signed-in caller may ask, since the locked account has no session left.
   */
  Rpc.make("Dev.unlock", {
    payload: { account: Schema.String, only: Schema.optional(Way) },
    error: Schema.Union([Unavailable, SignedOut, NotLocked, NotItsWay]),
  }),
  /**
   * Records the exit of a school `Dev.createSchool` made, as `school exit record` does, with the
   * deletion due today at the school. `UnknownSchool` for every other school.
   */
  Rpc.make("Dev.recordExit", {
    payload: { school: Schema.String },
    error: Schema.Union([Unavailable, SignedOut, UnknownSchool]),
  }),
  /** Takes back the exit of a school `Dev.createSchool` made, as `school exit cancel` does. */
  Rpc.make("Dev.cancelExit", {
    payload: { school: Schema.String },
    error: Schema.Union([Unavailable, SignedOut, UnknownSchool]),
  }),
  /**
   * Deletes a school `Dev.createSchool` made as `school exit delete --confirm` does, after
   * recording its exit due today as `Dev.recordExit` does, replacing any on record.
   */
  Rpc.make("Dev.deleteSchool", {
    payload: { school: Schema.String },
    error: Schema.Union([Unavailable, SignedOut, UnknownSchool]),
  }),
  /**
   * The newest mail kept for the address, such as the code that adds it to the caller's account.
   * `Mail.captured` lists the newest of every address, which parallel runs push each other out of.
   */
  Rpc.make("Dev.lastMail", {
    payload: { to: Schema.String },
    success: Mail.Captured,
    error: Schema.Union([Unavailable, SignedOut, NoMail]),
  }),
);
