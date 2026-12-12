/**
 * `console access`: an operator admits an account to a school, mints, lists and revokes its codes,
 * and records the day it signed its AVV, which both admissions and new codes wait for. `admit`
 * finds the account by `--email` or `--account`, and chooses `--course` for today's term.
 */
import { Access as Api } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { CivilTime, Course, School, Studienbuch } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Access } from "./Access.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { Schools } from "./Schools.ts";

export * as AccessCommand from "./AccessCommand.ts";

/** No account has the address or the id. */
export class UnknownAccount extends Schema.TaggedError<
  UnknownAccount,
  { readonly brand: unique symbol }
>()("AccessCommand.UnknownAccount", { account: Schema.String }) {}

/**
 * The account's address isn't confirmed, so it may be a stranger's, which `Expiry` deletes within
 * hours unless the account holds a school by then.
 */
export class Unconfirmed extends Schema.TaggedError<
  Unconfirmed,
  { readonly brand: unique symbol }
>()("AccessCommand.Unconfirmed", { account: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.account} hasn't confirmed its address, so it can't be admitted yet. The student confirms it with the code from the sign-up mail, or signs up again for a new mail, which admits it to the access code's school. For anything else, run admit again once it is confirmed.`;
  }
}

/** `admit` names the account by `--email` or by `--account`, and not both. */
export class AccountRequired extends Schema.TaggedError<
  AccountRequired,
  { readonly brand: unique symbol }
>()("AccessCommand.AccountRequired", {}) {}

/** Courses need a grade level, and a term that holds today. */
export class NoChoice extends Schema.TaggedError<NoChoice, { readonly brand: unique symbol }>()(
  "AccessCommand.NoChoice",
  { reason: Schema.String },
) {}

/** Before the school's AVV is on record, only `--owner` admits to it. */
export class NoAdmissionYet extends Schema.TaggedError<
  NoAdmissionYet,
  { readonly brand: unique symbol }
>()("AccessCommand.NoAdmissionYet", { school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.school} has no signed AVV on record, so only the owner's own accounts can be admitted to it, with --owner.`;
  }
}

/** A school with an exit on record gets no codes, since none of them would admit anyone. */
export class ExitRecorded extends Schema.TaggedError<
  ExitRecorded,
  { readonly brand: unique symbol }
>()("AccessCommand.ExitRecorded", { school: Schema.String, endsOn: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.school} has an exit on record, ending on ${this.endsOn} (school exit show), so it gets no access codes. Only \`school exit cancel\` takes the exit back.`;
  }
}

/** Before the school's AVV is on record, the console makes no codes for it. */
export class NoCodesYet extends Schema.TaggedError<NoCodesYet, { readonly brand: unique symbol }>()(
  "AccessCommand.NoCodesYet",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.school} has no signed AVV on record, so it gets no access codes. Once the school has signed the AVV and its Schulleitung has approved using Studienbuch, record it with: access avv record --school ${this.school} --signed-on <YYYY-MM-DD> --by <your name>`;
  }
}

/** The school's time zone, which a school without a published row yet counts in by default. */
const timeZoneOf = (school: School.Id) =>
  Effect.map(Schools.row(school), (row) =>
    Option.match(row, { onNone: () => School.defaultTimeZone, onSome: ({ timeZone }) => timeZone }),
  );

const decodeGradeLevel = Schema.decodeUnknownEffect(School.GradeLevel);

const decodeCourses = Schema.decodeUnknownEffect(Schema.Array(Course.Id));

const admit = Effect.fn("AccessCommand.admit")(
  function* (options: {
    readonly email: Option.Option<string>;
    readonly account: Option.Option<string>;
    readonly school: string;
    readonly grade: Option.Option<number>;
    readonly course: ReadonlyArray<string>;
    readonly owner: boolean;
  }) {
    const sql = yield* SqlClient.SqlClient;

    if (Option.isSome(options.email) === Option.isSome(options.account)) {
      return yield* AccountRequired.make();
    }

    const named = Option.getOrElse(
      Option.orElse(options.email, () => options.account),
      () => "",
    );

    const [found] = yield* sql<{
      readonly id: string;
      readonly email: string;
      readonly confirmed: boolean;
    }>`
      select id, email, "emailVerified" as confirmed from auth_user
      where ${Option.isSome(options.email) ? sql`lower(email) = lower(${named})` : sql`id = ${named}`}
    `;

    if (found === undefined) return yield* UnknownAccount.make({ account: named });

    // A placeholder address has nothing to confirm. A confirmed one never goes back.
    if (!found.confirmed && !Accounts.isPlaceholder(found.email)) {
      return yield* Unconfirmed.make({ account: named });
    }

    const school = yield* Schools.idOf(options.school);

    let choice = Option.none<Schools.Choice>();

    if (options.course.length > 0) {
      if (Option.isNone(options.grade)) {
        return yield* NoChoice.make({ reason: "--course needs --grade" });
      }

      const term = yield* Schools.currentTerm(school);

      if (Option.isNone(term)) {
        return yield* NoChoice.make({ reason: `${options.school} has no term that holds today` });
      }

      choice = Option.some({
        termId: term.value,
        gradeLevel: yield* decodeGradeLevel(options.grade.value),
        courseIds: yield* decodeCourses(options.course),
      });
    }

    const [covered, admitted] = yield* sql.withTransaction(
      Effect.gen(function* () {
        // The school before the account (docs/internals/sign-up-locks.md), so a publish keeps
        // this admission waiting before it holds what the account's pushes wait for.
        yield* Schools.holdSpaces(school, "share");
        yield* SchoolExit.refuseRecorded(school);

        const signed = yield* ProcessingAgreement.covers(school);

        if (!signed && !options.owner) return yield* NoAdmissionYet.make({ school });

        return [signed, yield* Access.admit(found.id, school, choice)] as const;
      }),
    );

    const before = covered ? "" : " as an owner's account, before its AVV";

    yield* Console.log(
      admitted.created
        ? `Admitted ${named} to ${school}${before}, notebook ${admitted.notebook}`
        : `${named} already has access to ${school}, notebook ${admitted.notebook}`,
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

const decodeKind = Schema.decodeUnknownEffect(Api.Kind);

/** `--expires` is neither a date nor a date and a time. */
export class BadExpiry extends Schema.TaggedError<BadExpiry, { readonly brand: unique symbol }>()(
  "AccessCommand.BadExpiry",
  { expires: Schema.String },
) {
  override get [CliError.userMessage]() {
    return "--expires takes a date such as 2027-01-31, which the code works through, or a date and time such as 2027-01-31T18:00 that the school's clock shows once";
  }
}

/** `--expires` names a time that has passed at the school. */
export class ExpiryPassed extends Schema.TaggedError<
  ExpiryPassed,
  { readonly brand: unique symbol }
>()("AccessCommand.ExpiryPassed", { expires: Schema.String, school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.expires} has passed at ${this.school} already`;
  }
}

const expiryText =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:T(?<hour>[01]\d|2[0-3]):(?<minute>[0-5]\d)(?::(?<second>[0-5]\d))?)?$/u;

const decodeDate = Schema.decodeUnknownOption(CivilTime.PlainDate);

/**
 * When a code made with `--expires <text>` stops working: the midnight after the date it names, or
 * the time it names, on the school's clock. A time the clock skips or shows twice is refused.
 */
const expiryOf = Effect.fn("AccessCommand.expiryOf")(function* (text: string, school: School.Id) {
  const parts = expiryText.exec(text)?.groups;

  if (parts === undefined || Option.isNone(decodeDate(text.slice(0, 10)))) {
    return yield* BadExpiry.make({ expires: text });
  }

  const wallClock = DateTime.makeZoned(
    {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour: Number(parts.hour ?? 0),
      minute: Number(parts.minute ?? 0),
      second: Number(parts.second ?? 0),
    },
    { timeZone: yield* timeZoneOf(school), adjustForTimeZone: true, disambiguation: "reject" },
  );

  if (Option.isNone(wallClock)) return yield* BadExpiry.make({ expires: text });

  const expiresAt =
    parts.hour === undefined ? DateTime.add(wallClock.value, { days: 1 }) : wallClock.value;

  if (!DateTime.isGreaterThan(expiresAt, yield* DateTime.now)) {
    return yield* ExpiryPassed.make({ expires: text, school });
  }

  return expiresAt;
});

const decodeUses = Schema.decodeUnknownEffect(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)));

const createCode = Effect.fn("AccessCommand.createCode")(function* (options: {
  readonly school: string;
  readonly kind: string;
  readonly uses: number;
  readonly expires: Option.Option<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const school = yield* Schools.idOf(options.school);
  const kind = yield* decodeKind(options.kind);
  const maxUses = yield* decodeUses(options.uses);

  const expiresAt = Option.isNone(options.expires)
    ? Option.none()
    : Option.some(yield* expiryOf(options.expires.value, school));

  const minted = yield* sql.withTransaction(
    Effect.gen(function* () {
      const exit = yield* SchoolExit.recordOf(school);

      if (Option.isSome(exit))
        return yield* ExitRecorded.make({ school, endsOn: exit.value.endsOn });

      if (!(yield* ProcessingAgreement.covers(school))) return yield* NoCodesYet.make({ school });

      return yield* AccessCodes.mint({
        school,
        kind,
        maxUses,
        expiresAt: Option.map(expiresAt, DateTime.toDateUtc),
      });
    }),
  );

  const until = Option.isNone(expiresAt)
    ? ""
    : `, until ${DateTime.formatIsoOffset(expiresAt.value)}`;

  // The only place the code is ever shown. The database keeps its hash.
  yield* Console.log(minted.code);
  yield* Console.error(`Code ${minted.id} for ${school}${until}. It is shown once.`);
});

const listCodes = Effect.fn("AccessCommand.listCodes")(function* (options: {
  readonly school: string;
}) {
  const school = yield* Schools.idOf(options.school);
  const exit = yield* SchoolExit.recordOf(school);

  if (Option.isSome(exit)) {
    yield* Console.log(
      `${school} has an exit on record, ending on ${exit.value.endsOn}, so none of its codes admits anyone. Only \`school exit cancel\` takes it back.`,
    );
  }

  const codes = yield* AccessCodes.list(school);

  for (const code of codes) {
    const uses = `${code.uses}/${code.maxUses}`;
    const ends = code.expiresAt === null ? "" : ` bis ${code.expiresAt.toISOString()}`;
    const revoked = code.revokedAt === null ? "" : " widerrufen";
    yield* Console.log(`${code.id} ${code.kind} ${uses}${ends}${revoked}`);
  }
});

const revokeCode = Effect.fn("AccessCommand.revokeCode")(function* (options: {
  readonly id: string;
}) {
  const revoked = yield* AccessCodes.revoke(options.id);

  yield* Console.log(revoked ? `Revoked ${options.id}` : `${options.id} was revoked or unknown`);
});

/** `avv record --signed-on` names a day after today at the school. */
export class SignedLater extends Schema.TaggedError<
  SignedLater,
  { readonly brand: unique symbol }
>()("AccessCommand.SignedLater", { signedOn: Schema.String, school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.signedOn} is after today at ${this.school}. An AVV counts from the day it is signed.`;
  }
}

/** `--signed-on` is no date. */
export class BadSignedOn extends Schema.TaggedError<
  BadSignedOn,
  { readonly brand: unique symbol }
>()("AccessCommand.BadSignedOn", { signedOn: Schema.String }) {
  override get [CliError.userMessage]() {
    return "--signed-on takes the day the school signed, such as 2027-01-15";
  }
}

/** `--by` names nobody. */
export class NobodyNamed extends Schema.TaggedError<
  NobodyNamed,
  { readonly brand: unique symbol }
>()("AccessCommand.NobodyNamed", {}) {
  override get [CliError.userMessage]() {
    return "--by names who sets the record";
  }
}

const decodeOperator = Schema.decodeUnknownOption(Schema.Trim.check(Schema.isNonEmpty()));

/** The operator `--by` names, which every console write records. */
export const operator = (by: string) =>
  Option.match(decodeOperator(by), {
    onNone: () => NobodyNamed.make(),
    onSome: (named) => Effect.succeed(named),
  });

const recordAgreement = Effect.fn("AccessCommand.recordAgreement")(function* (options: {
  readonly school: string;
  readonly signedOn: string;
  readonly by: string;
}) {
  const school = yield* Schools.idOf(options.school);
  const by = yield* operator(options.by);
  const signedOn = decodeDate(options.signedOn);

  if (Option.isNone(signedOn)) return yield* BadSignedOn.make({ signedOn: options.signedOn });

  const today = yield* Schools.today({ timeZone: yield* timeZoneOf(school) });

  if (CivilTime.order(signedOn.value, today) > 0) {
    return yield* SignedLater.make({ signedOn: options.signedOn, school });
  }

  yield* ProcessingAgreement.set(school, signedOn, by);

  yield* Console.log(
    `Recorded that ${school} signed the AVV and its Schulleitung approved Studienbuch on ${CivilTime.format(signedOn.value)}. The console now makes its access codes and admits its students.`,
  );
});

const clearAgreement = Effect.fn("AccessCommand.clearAgreement")(function* (options: {
  readonly school: string;
  readonly by: string;
}) {
  const school = yield* Schools.idOf(options.school);

  yield* ProcessingAgreement.set(school, Option.none(), yield* operator(options.by));

  yield* Console.log(
    `${school} has no signed AVV on record now. Its existing codes still work until revoked (access code list, access code revoke).`,
  );
});

const showAgreement = Effect.fn("AccessCommand.showAgreement")(function* (options: {
  readonly school: string;
}) {
  const school = yield* Schools.idOf(options.school);
  const record = yield* ProcessingAgreement.recordOf(school);

  yield* Console.log(
    Option.match(record, {
      onNone: () => `${school}: no signed AVV on record`,
      onSome: ({ signedOn, setBy, setAt }) =>
        signedOn === null
          ? `${school}: no signed AVV on record, cleared by ${setBy} at ${setAt.toISOString()}`
          : `${school}: AVV signed on ${signedOn}, recorded by ${setBy} at ${setAt.toISOString()}`,
    }),
  );
});

const by = Flag.String("by").pipe(
  Flag.withDescription("Who sets the record, which `avv show` names"),
);

const agreement = Command.make("avv").pipe(
  Command.withDescription(
    "The day a school signed its AVV. Before it, the console makes no codes for the school and admits only the owner's own accounts",
  ),
  Command.withSubcommands([
    Command.make("show", { school: Flag.String("school") }, showAgreement).pipe(
      Command.withDescription("The school's record, and who set it"),
    ),
    Command.make(
      "record",
      { school: Flag.String("school"), signedOn: Flag.String("signed-on"), by },
      recordAgreement,
    ).pipe(
      Command.withDescription(
        "Records the day the school had signed its AVV and its Schulleitung had approved using Studienbuch, such as 2027-01-15",
      ),
    ),
    Command.make("clear", { school: Flag.String("school"), by }, clearAgreement).pipe(
      Command.withDescription(
        "Takes the record back, for one on the wrong school or an AVV that ended. Codes made before stay until revoked",
      ),
    ),
  ]),
);

const codes = Command.make("code").pipe(
  Command.withDescription("A school's access codes, which sign-ups start with"),
  Command.withSubcommands([
    Command.make(
      "create",
      {
        school: Flag.String("school"),
        kind: Flag.String("kind"),
        uses: Flag.Int("uses"),
        expires: Flag.String("expires").pipe(
          Flag.withDescription(
            "A date the code works through, such as 2027-01-31, or a date and time it works until, such as 2027-01-31T18:00, at the school",
          ),
          Flag.optional,
        ),
      },
      createCode,
    ).pipe(
      Command.withDescription(
        "Prints a new code for --uses admissions, such as a class's size and a margin. Needs the school's AVV on record, and no exit on record",
      ),
    ),
    Command.make("list", { school: Flag.String("school") }, listCodes).pipe(
      Command.withDescription("The school's codes with their uses, without the codes themselves"),
    ),
    Command.make("revoke", { id: Flag.String("id") }, revokeCode).pipe(
      Command.withDescription("Ends a code for new sign-ups and unspent reservations"),
    ),
  ]),
);

export const command = Command.make("access").pipe(
  Command.withDescription("Accounts' access to schools"),
  Command.withSubcommands([
    Command.make(
      "admit",
      {
        email: Flag.String("email").pipe(Flag.optional),
        account: Flag.String("account").pipe(Flag.optional),
        school: Flag.String("school"),
        grade: Flag.Int("grade").pipe(Flag.optional),
        course: Flag.String("course").pipe(Flag.atLeast(0)),
        owner: Flag.Boolean("owner").pipe(
          Flag.withDescription(
            "The account is one of the owner's own, which a school without a signed AVV still admits (D114)",
          ),
          Flag.withDefault(false),
        ),
      },
      admit,
    ).pipe(
      Command.withDescription(
        "Admits the account of --email or --account to the school with a notebook there, and the courses for today's term. Needs a confirmed address or none, the school's AVV on record, or --owner, and no exit on record",
      ),
    ),
    codes,
    agreement,
  ]),
);
