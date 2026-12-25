/**
 * D97 Q6 on the server, as the privacy notice's "Speicherdauer" states it: the day each account last
 * signed in or used its session, and a daily sweep that mails an address 30 days ahead and deletes
 * the account through `Deletion.run` on its day, held while a lock keeps it from signing in and 30
 * days at least after the lift. Devices warn from their own last pull instead.
 */
import { CivilTime, DateText, Inactivity, School } from "@stu/core";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Console from "effect/Console";
import * as Cron from "effect/Cron";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { Deletion } from "./Deletion.ts";

export * as InactiveAccounts from "./InactiveAccounts.ts";

const decodeDate = Schema.decodeUnknownOption(CivilTime.PlainDate);

/**
 * Notes that the account used a session today (`Auth.resolve`), and forgets when its lock was
 * lifted, as the privacy notice promises. A day already noted writes nothing and waits for no other
 * check: `on conflict` alone would lock the row before it compares the days. Runs in no larger
 * transaction, whose commit wouldn't wait for the disk either.
 */
export const seen = Effect.fn("InactiveAccounts.seen")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const today = Inactivity.dateAt(DateTime.toEpochMillis(yield* DateTime.now));

  // Each write takes this with it, as `set local` for its transaction: the commit doesn't wait for
  // the disk, where a stall would hold the row and fail the account's other checks. A crash of
  // Postgres loses what the disk hasn't taken yet, about the last second or everything since a stall
  // began, and the next check writes it again.
  const unwaited = sql`set_config('synchronous_commit', 'off', true) = 'off'`;

  yield* sql`
    with noted as (
      insert into account_activity (account_id, active_on)
      select ${account}, ${CivilTime.format(today)}::date
      where not exists (
        select from account_activity
        where account_id = ${account} and active_on >= ${CivilTime.format(today)}::date
      ) and ${unwaited}
      on conflict (account_id) do update set active_on = excluded.active_on
      where account_activity.active_on < excluded.active_on
    )
    delete from account_unlock
    where account_id = ${account} and unlocked_at < now() and ${unwaited}
  `;
});

/** What the sweep knows of an account. */
export const Standing = Schema.Struct({
  account: Schema.String,
  /** Its last sign-in or sync, or the day it was created if it never had a session. */
  activeOn: CivilTime.PlainDate,
  warnedFor: Schema.OptionFromNullOr(CivilTime.PlainDate),
  /** The day a mail named whose address took no mail. It goes again until then. */
  refusedFor: Schema.OptionFromNullOr(CivilTime.PlainDate),
  /** Its confirmed address. An account without one is warned on its devices only. */
  email: Schema.OptionFromNullOr(Schema.String),
  /** Whether an operator's lock (`Lockouts`) refuses every way in, or admits one since `unlock --only`. */
  lock: Schema.Literals(["none", "full", "one way"]),
  /** The day its lock was last lifted, fully or to one way in. */
  unlockedOn: Schema.OptionFromNullOr(CivilTime.PlainDate),
});

export type Standing = typeof Standing.Type;

const decodeStandings = Schema.decodeUnknownEffect(Schema.Array(Standing));

/** What the sweep does with an account today. */
export type Step = Data.TaggedEnum<{
  Wait: {};
  Warn: {
    readonly to: string;
    /** The day the mail names, 30 days on at least, which holds once a server takes it. */
    readonly deletion: CivilTime.PlainDate;
    /** The day the account goes if the address takes no mail, which a first refusal fixes. */
    readonly ifRefused: CivilTime.PlainDate;
  };
  Delete: {};
}>;

export const Step = Data.taggedEnum<Step>();

const onOrAfter = (date: CivilTime.PlainDate, than: CivilTime.PlainDate) =>
  CivilTime.order(date, than) >= 0;

const later = (date: CivilTime.PlainDate, than: CivilTime.PlainDate) =>
  onOrAfter(date, than) ? date : than;

/** An account's deletion day as of a date, and whether a mail names it. */
export interface Plan {
  readonly deletion: CivilTime.PlainDate;
  /**
   * `unsent` for a mail still to go out, whose day `deletion` is if it goes that date, and
   * `refused` for one whose address took no mail, which goes again until `deletion`.
   */
  readonly mail: "no address" | "sent" | "refused" | "unsent";
  /** A lock that refuses every way in holds the deletion until it's lifted. */
  readonly held: boolean;
}

/**
 * The rule's day for an account without an address, or 30 days after its lock was lifted if that
 * is later, as a mail gives. One with an address goes on the day its mail named, which a late mail
 * moves on so it still gives 30 days. A mail that named an earlier day than that no longer counts.
 */
export const plan = (standing: Standing, today: CivilTime.PlainDate): Plan => {
  const ruleDay = Inactivity.deletionDay(standing.activeOn);

  const due = Option.match(standing.unlockedOn, {
    onNone: () => ruleDay,
    onSome: (lifted) => later(ruleDay, CivilTime.addDays(lifted, Inactivity.warningDays)),
  });

  const held = standing.lock === "full";

  if (Option.isNone(standing.email)) return { deletion: due, mail: "no address", held };

  const current = (named: Option.Option<CivilTime.PlainDate>) =>
    Option.filter(named, (day) => onOrAfter(day, due));

  const warned = current(standing.warnedFor);

  if (Option.isSome(warned)) return { deletion: warned.value, mail: "sent", held };

  const refused = current(standing.refusedFor);

  if (Option.isSome(refused)) return { deletion: refused.value, mail: "refused", held };

  return {
    deletion: later(due, CivilTime.addDays(today, Inactivity.warningDays)),
    mail: "unsent",
    held,
  };
};

/**
 * A deletion on its day unless a lock holds it, and before it a mail from its warning day until one
 * goes out. A held account gets none, since no day applies; its unlock gives a new one.
 */
export const step = (standing: Standing, today: CivilTime.PlainDate): Step => {
  const { deletion, mail, held } = plan(standing, today);

  if (onOrAfter(today, deletion)) return held ? Step.Wait() : Step.Delete();

  if (held || mail === "no address" || mail === "sent") return Step.Wait();

  const named = later(deletion, CivilTime.addDays(today, Inactivity.warningDays));

  return Option.match(standing.email, {
    onNone: () => Step.Wait(),
    onSome: (to) =>
      onOrAfter(today, Inactivity.warningDay(deletion))
        ? Step.Warn({ to, deletion: named, ifRefused: deletion })
        : Step.Wait(),
  });
};

/**
 * The accounts last seen on `latest` or before, or every one without it: the later of their noted
 * day and the days of their sessions, so a sign-in counts before its first request notes it. One
 * without a row is dated by its creation, as an unconfirmed sign-up is. Only a confirmed address
 * counts.
 */
const standings = Effect.fn("InactiveAccounts.standings")(function* (
  latest: Option.Option<CivilTime.PlainDate>,
  account?: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql`
    select account, active_on::text as "activeOn", warned_for::text as "warnedFor",
      refused_for::text as "refusedFor", email, lock, unlocked_on::text as "unlockedOn"
    from (
      select u.id as account,
        greatest(
          coalesce(a.active_on, (u."createdAt" at time zone ${School.defaultTimeZone})::date),
          (
            select max((s."updatedAt" at time zone ${School.defaultTimeZone})::date)
            from auth_session s where s."userId" = u.id
          )
        ) as active_on,
        a.warned_for,
        a.refused_for,
        case when u."emailVerified" then u.email end as email,
        -- A lock admits no way in until Lockouts.admitOnly names one.
        case when l.account_id is null then 'none' when l.only_way is null then 'full'
          else 'one way' end as lock,
        (ul.unlocked_at at time zone ${School.defaultTimeZone})::date as unlocked_on
      from auth_user u left join account_activity a on a.account_id = u.id
        left join account_lockout l on l.account_id = u.id
        left join account_unlock ul on ul.account_id = u.id
      where ${account === undefined ? sql`true` : sql`u.id = ${account}`}
    ) s
    where ${Option.match(latest, {
      onNone: () => sql`true`,
      onSome: (day) => sql`active_on <= ${CivilTime.format(day)}::date`,
    })}
    order by account
  `;

  return yield* decodeStandings(rows);
});

/** What the sweep knows of the account, however long ago it was last seen. */
export const standingOf = Effect.fn("InactiveAccounts.standingOf")(function* (account: string) {
  const [standing] = yield* standings(Option.none(), account);

  return Option.fromNullishOr(standing);
});

/**
 * The latest last day of an account that may go or be warned by `day`. A deletion more than a month
 * after it needs nothing, and two months leave room for the shortest. `plan` decides each account.
 */
const latestLastDay = (day: CivilTime.PlainDate) =>
  CivilTime.addMonths(day, -(Inactivity.months - 2));

/** A sign-in or a sync came before the deletion took the account's lock, so the account stays. */
export class Kept extends Schema.TaggedError<Kept, { readonly brand: unique symbol }>()(
  "InactiveAccounts.Kept",
  {},
) {}

/**
 * Under the deletion's account lock, the account's standing still says it goes today. A sign-in
 * that committed first holds a session of today, and one that comes later finds the account gone.
 */
const stillDue = Effect.fn("InactiveAccounts.stillDue")(function* (
  account: string,
  today: CivilTime.PlainDate,
) {
  const [standing] = yield* standings(Option.some(today), account);

  if (standing === undefined || step(standing, today)._tag !== "Delete") return yield* Kept.make();
});

/**
 * The warning mail, in the words the legal thread approved on 11.12.2026 except a locked account's
 * advice: its lock admits one way in since an `--only` unlock (a full one gets no mail), so the
 * mail sends the student to their school. A lift notes no activity, so the sign-in must still
 * come before the day.
 */
export const warningMail = (
  to: string,
  lastDay: CivilTime.PlainDate,
  deletion: CivilTime.PlainDate,
  locked: boolean,
): Mail.Message => ({
  to,
  subject: `Dein Studienbuch-Konto wird am ${DateText.formal(deletion)} gelöscht`,
  text: [
    "Hallo,",
    "",
    `seit dem ${DateText.formal(lastDay)} hat sich kein Gerät mehr mit deinem Studienbuch-Konto angemeldet oder abgeglichen. Ein Konto, mit dem sich ${Inactivity.months} Monate lang kein Gerät angemeldet oder abgeglichen hat, löschen wir mit allen Einträgen von unseren Servern. Dein Konto löschen wir deshalb am ${DateText.formal(deletion)}.`,
    "",
    locked
      ? `Dein Konto ist derzeit gesperrt. Wenn du es behalten möchtest, wende dich an deine Schule. Sobald du dich wieder anmelden kannst, öffne Studienbuch vor dem ${DateText.formal(deletion)} mit Internetverbindung auf einem deiner Geräte und melde dich an. Dann bleibt alles, wie es ist.`
      : "Wenn du es behalten möchtest, öffne Studienbuch vorher mit Internetverbindung auf einem deiner Geräte und melde dich an, falls die App danach fragt. Dann bleibt alles, wie es ist.",
    "",
    "Wenn du dein Konto nicht mehr brauchst, musst du nichts tun.",
  ].join("\n"),
});

type Outcome = "deleted" | "kept" | "warned" | "failed" | "skipped";

/** Takes the account's step, and answers what came of it. Logs carry its id and tags only. */
const apply = Effect.fn("InactiveAccounts.apply")(function* (
  standing: Standing,
  today: CivilTime.PlainDate,
) {
  const sql = yield* SqlClient.SqlClient;
  const next = step(standing, today);
  const { account } = standing;

  if (next._tag === "Wait") return "skipped" satisfies Outcome;

  // Every tester shares the personas (D98), so none goes for being quiet.
  if (yield* DemoAccounts.isDemo(account)) return "skipped" satisfies Outcome;

  if (next._tag === "Delete") {
    return yield* Deletion.run(account, { listed: false, guard: stillDue(account, today) }).pipe(
      Effect.as<Outcome>("deleted"),
      Effect.catchTags({ "InactiveAccounts.Kept": () => Effect.succeed<Outcome>("kept") }),
    );
  }

  const mail = yield* Mail.Service;

  // The notice promises a confirmed address a mail. A mail the server took and that bounces later
  // counts as sent, and so does one to an address that takes no mail: the account goes on the day
  // that mail named, and it goes again daily until then. After any other failure no mail left us.
  const refused = yield* mail
    .send(warningMail(next.to, standing.activeOn, next.deletion, standing.lock === "one way"))
    .pipe(
      Effect.as(false),
      Effect.catchIf(Mail.refusedRecipient, (error) =>
        Effect.as(
          Effect.logWarning(
            "An inactive account's address takes no mail, and it goes on the day the first refusal fixed",
          ).pipe(Effect.annotateLogs({ account, status: error.status })),
          true,
        ),
      ),
    );

  // An account that never had a session gets its row here, dated as the sweep read it.
  yield* sql`
    insert into account_activity (account_id, active_on, warned_for, refused_for)
    values (${account}, ${CivilTime.format(standing.activeOn)}::date,
      ${refused ? null : CivilTime.format(next.deletion)}::date,
      ${refused ? CivilTime.format(next.ifRefused) : null}::date)
    on conflict (account_id) do update
    set warned_for = coalesce(excluded.warned_for, account_activity.warned_for),
      refused_for = coalesce(excluded.refused_for, account_activity.refused_for)
  `;

  return refused ? ("failed" satisfies Outcome) : ("warned" satisfies Outcome);
});

/** Takes every account's step for `today`. One that fails leaves the rest, and tries again tomorrow. */
export const sweep = Effect.fn("InactiveAccounts.sweep")(function* (today: CivilTime.PlainDate) {
  const counts = { deleted: 0, warned: 0, failed: 0 };

  for (const standing of yield* standings(Option.some(latestLastDay(today)))) {
    const outcome = yield* apply(standing, today).pipe(
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logWarning(
            "An inactive account's step failed, and its next date tries again",
          ).pipe(
            Effect.annotateLogs({ account: standing.account, failure: Jobs.failureTag(cause) }),
          ),
          "failed" satisfies Outcome,
        ),
      ),
    );

    if (outcome === "deleted" || outcome === "warned" || outcome === "failed") counts[outcome]++;
  }

  return counts;
});

/** The hour of the day the sweep runs (`School.dailyDue`), so its mail arrives in the morning. */
export const hour = 9;

/** Runs today's sweep once it's due, and records its counts, or the tag of what failed. */
export const sweepDue = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;

  const [last] = yield* sql<{ readonly sweptOn: string }>`
    select swept_on::text as "sweptOn" from inactivity_sweep order by swept_on desc limit 1
  `;

  const lastRun = Option.flatMap(Option.fromNullishOr(last), ({ sweptOn }) => decodeDate(sweptOn));

  if (!School.dailyDue(undefined, DateTime.toEpochMillis(now), hour, lastRun)) return;

  const today = Inactivity.dateAt(DateTime.toEpochMillis(now));

  const outcome = yield* sweep(today).pipe(
    Effect.map((counts) => ({ ...counts, failure: null })),
    Effect.catchCause((cause) =>
      Effect.succeed({
        deleted: null,
        warned: null,
        failed: null,
        failure: Jobs.failureTag(cause),
      }),
    ),
  );

  yield* sql`
    insert into inactivity_sweep (swept_on, swept_at, deleted, warned, failed, failure)
    values (${CivilTime.format(today)}::date, ${DateTime.toDateUtc(now)}, ${outcome.deleted},
      ${outcome.warned}, ${outcome.failed}, ${outcome.failure})
    on conflict (swept_on) do update set swept_at = excluded.swept_at, deleted = excluded.deleted,
      warned = excluded.warned, failed = excluded.failed, failure = excluded.failure
  `;

  yield* (
    outcome.failure === null
      ? Effect.logInfo("Swept inactive accounts")
      : Effect.logWarning("The inactive accounts' sweep failed, and the next date tries again")
  ).pipe(Effect.annotateLogs(outcome));
}).pipe(Effect.orDie);

/** The hourly slot that runs `sweepDue`. */
export const layer = ClusterCron.make({
  name: "inactive-accounts",
  cron: Cron.parseUnsafe("0 * * * *", "UTC"),
  // One executor for every slot, so a slot replayed after a restart never overlaps a fresh one.
  calculateNextRunFromPrevious: true,
  execute: sweepDue.pipe(Effect.andThen(Jobs.recordRun("inactive-accounts"))),
});

const iso = (date: Date) => DateTime.formatIso(DateTime.fromDateUnsafe(date));

/**
 * The last sweeps by their counts, and each account the sweep deletes within `days` from today, by
 * id with its day and its mail. Demo accounts never go, and a lock that refuses every way in holds
 * an account, so neither shows.
 */
export const report = Effect.fn("InactiveAccounts.report")(function* (days: number) {
  const sql = yield* SqlClient.SqlClient;
  const today = Inactivity.dateAt(DateTime.toEpochMillis(yield* DateTime.now));
  const until = CivilTime.addDays(today, days);

  const sweeps = yield* sql<{
    readonly sweptOn: string;
    readonly sweptAt: Date;
    readonly deleted: number | null;
    readonly warned: number | null;
    readonly failed: number | null;
    readonly failure: string | null;
  }>`
    select swept_on::text as "sweptOn", swept_at as "sweptAt", deleted, warned, failed, failure
    from inactivity_sweep order by swept_on desc limit 7
  `;

  const planned: Array<{ readonly account: string } & Plan> = [];

  for (const standing of yield* standings(Option.some(latestLastDay(until)))) {
    const next = plan(standing, today);

    if (
      !next.held &&
      onOrAfter(until, next.deletion) &&
      !(yield* DemoAccounts.isDemo(standing.account))
    ) {
      planned.push({ account: standing.account, ...next });
    }
  }

  planned.sort((a, b) => CivilTime.order(a.deletion, b.deletion));

  return [
    ...(sweeps.length === 0
      ? ["last sweeps  none"]
      : [
          "last sweeps",
          ...sweeps.map((sweep) =>
            sweep.failure === null
              ? `  ${sweep.sweptOn} at ${iso(sweep.sweptAt)}: ${sweep.deleted ?? 0} deleted, ${sweep.warned ?? 0} warned, ${sweep.failed ?? 0} failed`
              : `  ${sweep.sweptOn} at ${iso(sweep.sweptAt)}: failed with ${sweep.failure}`,
          ),
        ]),
    planned.length === 0
      ? `deleted by ${CivilTime.format(until)}  none`
      : `deleted by ${CivilTime.format(until)}  ${planned.length}`,
    ...planned.map(
      (account) =>
        `  ${CivilTime.format(account.deletion)} ${account.account}, mail ${account.mail}`,
    ),
  ];
});

const days = Flag.Int("days").pipe(
  Flag.withDefault(Inactivity.warningDays),
  Flag.withDescription("How many days ahead to list the accounts the sweep deletes"),
);

/** `console accounts inactive`. */
export const command = Command.make("inactive", { days }, (flags) =>
  Effect.flatMap(report(flags.days), (lines) => Console.log(lines.join("\n"))),
).pipe(Command.withDescription("The last sweeps, and the accounts it deletes within --days"));
