/**
 * One account's state as `console accounts show` prints it: its lock, its deletion day, its
 * schools, and every way in with the key state `WaysIn.list` reads. It prints ids, kinds, times,
 * counts and what each session's user agent says it runs on, never an address, a person's name, a
 * key or a token, since the journal keeps what the console prints.
 */
import type { WaysIn as Api } from "@stu/api/WaysIn";
import { CivilTime, DateText, DeviceName, Inactivity } from "@stu/core";
import { CryptoSuite, Wrapper } from "@stu/e2ee";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountAddress } from "../auth/AccountAddress.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { Lockouts } from "../auth/Lockouts.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import type { AccountLookup } from "./AccountLookup.ts";
import { InactiveAccounts } from "./InactiveAccounts.ts";
import { WaysIn } from "./WaysIn.ts";

export * as AccountReport from "./AccountReport.ts";

/** When the 13-month sweep deletes an account, and from which last day. Demo accounts never go. */
export type Deletion = Data.TaggedEnum<{
  Never: {};
  Planned: { readonly lastDay: CivilTime.PlainDate } & InactiveAccounts.Plan;
}>;

export const Deletion = Data.taggedEnum<Deletion>();

/** The account's deletion day as the sweep plans it today, or none once the account is gone. */
export const deletionOf = Effect.fn("AccountReport.deletionOf")(function* (account: string) {
  if (yield* DemoAccounts.isDemo(account)) return Option.some(Deletion.Never());

  const today = Inactivity.dateAt(DateTime.toEpochMillis(yield* DateTime.now));

  return Option.map(yield* InactiveAccounts.standingOf(account), (standing) =>
    Deletion.Planned({ lastDay: standing.activeOn, ...InactiveAccounts.plan(standing, today) }),
  );
});

/**
 * "deletion 2028-01-12, mail unsent", and ", held while locked" while a lock holds it, or that a
 * demo account never goes.
 */
export const deletionText = (deletion: Deletion) =>
  deletion._tag === "Never"
    ? "never deleted (demo account)"
    : `deletion ${CivilTime.format(deletion.deletion)}, mail ${deletion.mail}${deletion.held ? ", held while locked" : ""}`;

/** An account's schools, each with the deletion day of its exit while one is on record. */
export type Schools = ReadonlyArray<{
  readonly school: string;
  readonly notebook: string;
  readonly admittedAt: DateTime.Utc;
  readonly exitOn: Option.Option<CivilTime.PlainDate>;
}>;

const decodeDay = Schema.decodeUnknownEffect(CivilTime.PlainDate);

/** The schools that admitted the account, earliest first, with their exits' deletion days. */
export const schoolsOf = Effect.fn("AccountReport.schoolsOf")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  // An exit whose deletion ran took the school's access rows with it, so only open ones join.
  const rows = yield* sql<{
    readonly school: string;
    readonly notebook: string;
    readonly admittedAt: Date;
    readonly exitOn: string | null;
  }>`
    select access.school_id as school, access.notebook_id as notebook,
      access.admitted_at as "admittedAt", exit.ends_on::text as "exitOn"
    from school_access access
    left join school_exit exit on exit.school_id = access.school_id and exit.deleted_at is null
    where access.account_id = ${account}
    order by access.admitted_at, access.school_id
  `;

  return yield* Effect.forEach(
    rows,
    ({ exitOn, admittedAt, ...row }) =>
      Effect.map(
        exitOn === null ? Effect.succeedNone : Effect.asSome(Effect.orDie(decodeDay(exitOn))),
        (day): Schools[number] => ({
          ...row,
          admittedAt: DateTime.fromDateUnsafe(admittedAt),
          exitOn: day,
        }),
      ),
    { concurrency: 1 },
  );
});

/**
 * When a school with an exit on record takes the account or its part there. The account goes on
 * its last school's exit day, as the school's deletion takes accounts at no other school, unless
 * the 13-month day comes first and no lock holds it; an exit doesn't wait for a lock.
 */
export const exitText = (deletion: Option.Option<Deletion>, schools: Schools) => {
  const leaving = schools.flatMap(({ school, exitOn }) =>
    Option.toArray(Option.map(exitOn, (day) => ({ school, day }))),
  );

  if (leaving.length === 0) return Option.none<string>();

  const kept = schools.length - leaving.length;

  if (kept > 0) {
    const parts = leaving.map(
      ({ school, day }) => `${school}'s part goes ${DateText.numeric(day)} with its exit`,
    );

    return Option.some(
      `${parts.join(", ")}; the account stays at ${kept === 1 ? "1 school" : `${kept} schools`} without an exit`,
    );
  }

  const last = leaving.reduce((a, b) => (CivilTime.order(a.day, b.day) < 0 ? b : a));

  const inactive = Option.flatMap(deletion, (plan) =>
    plan._tag === "Planned" && !plan.held ? Option.some(plan.deletion) : Option.none(),
  );

  if (Option.isSome(inactive) && CivilTime.order(inactive.value, last.day) < 0) {
    return Option.some(
      `account goes ${DateText.numeric(inactive.value)} after 13 months away, before ${last.school}'s exit on ${DateText.numeric(last.day)}`,
    );
  }

  return Option.some(
    `account goes ${DateText.numeric(last.day)} with ${last.school}'s exit, its ${leaving.length === 1 ? "only" : "last"} school`,
  );
};

/** "since 2026-12-12T21:04:00.000Z, reason inc-1", with ", only card" while it admits one way. */
export const lockText = ({ lockedAt, reason, only }: Lockouts.Lockout) =>
  [
    `since ${DateTime.formatIso(lockedAt)}, reason ${reason}`,
    ...Option.toArray(Option.map(only, (way) => `only ${way}`)),
  ].join(", ");

/** Everything `accounts show` prints about an account. */
export interface Report {
  readonly account: AccountLookup.Account;
  readonly password: boolean;
  readonly lock: Option.Option<Lockouts.Lockout>;
  readonly deletion: Option.Option<Deletion>;
  readonly schools: Schools;
  readonly ways: Api.List;
  /** What each session's user agent says it runs on, by session id. */
  readonly agents: ReadonlyMap<string, string | null>;
  /** Whether the renewal due drops the passkey links of sessions that ended. */
  readonly dropsEndedLinks: boolean;
}

/** Reads the account's report, each part from the module that owns it. */
export const of = Effect.fn("AccountReport.of")(function* (account: AccountLookup.Account) {
  const sql = yield* SqlClient.SqlClient;

  const agents = yield* sql<{ readonly id: string; readonly userAgent: string | null }>`
    select id, "userAgent" from auth_session where "userId" = ${account.id}
  `;

  return {
    account,
    password: yield* AccountAddress.signsIn(account.id),
    lock: yield* Lockouts.find(account.id),
    deletion: yield* deletionOf(account.id),
    schools: yield* schoolsOf(account.id),
    ways: yield* WaysIn.list(account.id, Option.none()),
    agents: new Map(agents.map(({ id, userAgent }) => [id, userAgent])),
    dropsEndedLinks: yield* KeyStore.dropsEndedLinks(account.id),
  } satisfies Report;
});

/**
 * Whether the account can sign in with `only`, as `accounts show` lists its ways in. Not with a card
 * the student hasn't confirmed, whose code nobody may have.
 */
export const signsInWith = Effect.fn("AccountReport.signsInWith")(
  function* (account: AccountLookup.Account, only: typeof Lockouts.Only.Type) {
    if (only === "card") return yield* CardLogins.confirmed(account.id);

    const { password, ways } = yield* of(account);

    if (only === "password") return password;

    return ways.passkeys.some(({ id }) => only === `passkey:${id}`);
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

const time = (instant: DateTime.Utc | null) =>
  instant === null ? "unknown" : DateTime.formatIso(instant);

/**
 * What "Geräte" shows for a session, as far as the server can tell: a browser by the name it gives
 * itself there, the app only as the app, since a phone's name is encrypted (ADR 0039). React
 * Native's client on iOS names Darwin; on Android it names only the app. An iPad's Safari asks for
 * desktop pages as a Mac, which only its touch screen gives away, and the server sees none.
 */
// Better Auth stores "" for a session made without a request, such as a demo persona's.
const agentText = (userAgent: string | null | undefined) =>
  userAgent === null || userAgent === undefined || userAgent === ""
    ? "unknown agent"
    : userAgent.startsWith("Mozilla/")
      ? DeviceName.ofBrowser(userAgent, false).replace(/ auf macOS$/u, " auf macOS oder iPad")
      : / Darwin\//u.test(userAgent)
        ? "App auf iOS"
        : "App";

/** The lines `accounts show` prints for `report`. */
export const lines = (report: Report): ReadonlyArray<string> => {
  const { account, ways } = report;
  const { keys } = ways;
  const sessionOf = new Map(ways.added.map(({ wrapperId, session }) => [wrapperId, session]));
  const live = new Set(ways.devices.map(({ id }) => id));
  const listed = keys.wrappers.map(({ statement }) => statement);
  const ofKind = (kind: number) => listed.filter((statement) => statement.kind === kind);
  const generation = keys.records.at(-1)?.generation;

  const deviceKey = (session: string) =>
    ofKind(Wrapper.kindByte.device)
      .filter(({ id }) => sessionOf.get(id) === session)
      .map(({ id }) => `device key ${id}`)
      .join("  ") || "no device key";

  const linkedBy = (credentialId: string) => {
    const links = ofKind(Wrapper.kindByte.prf)
      .filter((statement) => statement.credentialId === credentialId)
      .map(({ id }) => {
        const session = sessionOf.get(id) ?? null;

        if (session === null) return "linked without a session";

        return live.has(session) ? `linked by ${session}` : `linked by ${session} (ended)`;
      });

    return links.length === 0 ? "not linked" : links.join(", ");
  };

  return [
    [
      `account   ${account.id}`,
      `created ${DateTime.formatIso(account.createdAt)}`,
      `address ${account.address}`,
      `password ${report.password ? "yes" : "no"}`,
    ].join("  "),
    Option.match(report.lock, {
      onNone: () => "lock      none",
      onSome: (lockout) => `lock      ${lockText(lockout)}`,
    }),
    Option.match(report.deletion, {
      // The lookup found the account, so only a deletion since then leaves no standing.
      onNone: () => "activity  unknown (account gone)",
      onSome: (deletion) =>
        deletion._tag === "Never"
          ? `activity  ${deletionText(deletion)}`
          : [
              `activity  last ${CivilTime.format(deletion.lastDay)}, ${deletionText(deletion)}`,
              account.address === "unconfirmed" && report.schools.length === 0
                ? ", or sooner by Expiry as an unfinished sign-up"
                : "",
            ].join(""),
    }),
    `schools   ${report.schools.length}`,
    ...report.schools.map(
      ({ school, admittedAt, notebook, exitOn }) =>
        `  ${school}  admitted ${DateTime.formatIso(admittedAt)}  notebook ${notebook}${Option.match(
          exitOn,
          { onNone: () => "", onSome: (day) => `  exit, deletion ${DateText.numeric(day)}` },
        )}`,
    ),
    ...Option.toArray(
      Option.map(exitText(report.deletion, report.schools), (text) => `exit      ${text}`),
    ),
    `sessions  ${ways.devices.length}`,
    ...ways.devices.map(
      ({ id, signedInAt, renewedAt }) =>
        `  ${id}  ${agentText(report.agents.get(id))}  signed in ${DateText.dayAtTime(DateTime.toEpochMillis(signedInAt))} (${DateTime.formatIso(signedInAt)})  renewed ${DateTime.formatIso(renewedAt)}  ${deviceKey(id)}`,
    ),
    `passkeys  ${ways.passkeys.length}`,
    ...ways.passkeys.map((passkey) =>
      [
        `  ${passkey.id}`,
        `aaguid ${passkey.aaguid ?? "none"}`,
        `made ${time(passkey.createdAt)}`,
        passkey.lastUsed === null
          ? "never opened the notebook"
          : `opened the notebook ${DateTime.formatIso(passkey.lastUsed)}`,
        linkedBy(passkey.credentialId),
      ].join("  "),
    ),
    ways.card === null
      ? "card      none"
      : [
          `card      ${ways.card.signsIn ? "signs in" : "doesn't sign in"}`,
          ofKind(Wrapper.kindByte.code).length > 0
            ? "opens the notebook"
            : "doesn't open the notebook",
          ways.card.lastUsed === null
            ? "never used"
            : `last used ${DateTime.formatIso(ways.card.lastUsed)}`,
          `staged ${keys.staged.length}`,
          // Nobody may have such a card's code, so it's no way back an operator can count on.
          `unconfirmed ${keys.wrappers.filter(({ confirmed }) => !confirmed).length}`,
        ].join("  "),
    generation === undefined
      ? "keys      none"
      : [
          `keys      generation ${generation}`,
          keys.renewal
            ? report.dropsEndedLinks
              ? "renewal due (drops ended links)"
              : "renewal due"
            : "no renewal due",
          `listed: device ${ofKind(Wrapper.kindByte.device).length}, passkey links ${ofKind(Wrapper.kindByte.prf).length}, card ${ofKind(Wrapper.kindByte.code).length}`,
        ].join("  "),
  ];
};
