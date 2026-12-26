import { Accounts } from "@stu/api/Accounts";
import { Mail as ApiMail } from "@stu/api/Mail";
import { System } from "@stu/api/System";
import { desc } from "drizzle-orm";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { createTransport } from "nodemailer";
import { Deployment } from "../config/Deployment.ts";
import { Database } from "../database/Database.ts";
import { MailTables } from "./MailTables.ts";

export * as Mail from "./Mail.ts";

/** One plain-text mail, without the `footer`. Its content never reaches a log. */
export interface Message {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/**
 * A mail didn't go out. It keeps only the kind of failure, the SMTP reply code, its enhanced status
 * such as `5.1.1`, and the command the server answered, because the error itself and the rest of
 * the reply may carry the recipient or the message.
 */
export class SendFailed extends Schema.TaggedError<SendFailed, { readonly brand: unique symbol }>()(
  "Mail.SendFailed",
  {
    code: Schema.String,
    responseCode: Schema.optional(Schema.Int),
    status: Schema.optional(Schema.String),
    command: Schema.optional(Schema.String),
  },
) {}

/** `MAIL_URL=capture:` outside development and preview, where real people expect their mail. */
export class CaptureNotAllowed extends Schema.TaggedError<
  CaptureNotAllowed,
  { readonly brand: unique symbol }
>()("Mail.CaptureNotAllowed", { environment: Schema.String }) {}

// What nodemailer's errors say about themselves: `code` such as EAUTH, the server's reply, and the
// command it answered, such as "RCPT TO".
const decodeSmtpError = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.optional(Schema.String),
    responseCode: Schema.optional(Schema.Int),
    response: Schema.optional(Schema.String),
    command: Schema.optional(Schema.String),
  }),
);

// RFC 3463's status after the reply code, as in "550 5.1.1 <address>: no such user".
const enhancedStatus = (response: string | undefined) =>
  response?.match(/^\d{3}[ -]([245]\.\d{1,3}\.\d{1,3})(?:\s|$)/)?.[1];

export class Service extends Context.Service<
  Service,
  { readonly send: (message: Message) => Effect.Effect<void, SendFailed> }
>()("@stu/server/infra/mail/Mail/Service") {}

/** What every mail ends with, in the legal thread's words: nobody reads a reply to our sender. */
export const footer =
  "Antworten auf diese Mail liest niemand. Bei Fragen hilft dir deine Schule, oder du schreibst an info@urbs.one.";

/**
 * Every layer's `send`, which puts the `footer` under each mail. An account without an address has
 * a placeholder under `.invalid`, and no path, present or future, may hand one to the mail
 * provider, so it fails as `placeholder`.
 */
const make = (send: (message: Message) => Effect.Effect<void, SendFailed>) =>
  Service.of({
    send: (message) =>
      Accounts.isPlaceholder(message.to)
        ? Effect.fail(SendFailed.make({ code: "placeholder" }))
        : send({ ...message, text: `${message.text}\n\n${footer}` }),
  });

/** Keeps each mail in `captured_mail` instead of sending it. */
export const layerCapture = Layer.effect(Service)(
  Effect.gen(function* () {
    const db = yield* Database.Drizzle;

    return make(
      Effect.fn("Mail.capture")(function* (message: Message) {
        const sentAt = DateTime.toDateUtc(yield* DateTime.now);

        yield* db
          .insert(MailTables.capturedMail)
          .values({ ...message, sentAt })
          .pipe(Effect.mapError(() => SendFailed.make({ code: "capture" })));
      }),
    );
  }),
);

const capturedOf = (row: typeof MailTables.capturedMail.$inferSelect) =>
  ApiMail.Captured.make({ ...row, sentAt: DateTime.fromDateUnsafe(row.sentAt) });

/** The newest captured mail to the address, which Better Auth writes in lowercase. */
export const lastTo = Effect.fn("Mail.lastTo")(function* (address: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<typeof MailTables.capturedMail.$inferSelect>`
    select id, "to", subject, text, sent_at as "sentAt" from captured_mail
    where "to" = ${address.toLowerCase()} order by sent_at desc limit 1
  `.pipe(Effect.orDie);

  return Option.map(Option.fromUndefinedOr(row), capturedOf);
});

/** The newest captured mail first, for the console in development and preview. */
export const captured = Effect.gen(function* () {
  const { environment } = yield* Deployment.Current;

  if (!System.isDevelopmentOrPreview(environment)) {
    return yield* ApiMail.NotCaptured.make();
  }

  const db = yield* Database.Drizzle;

  const rows = yield* db
    .select()
    .from(MailTables.capturedMail)
    .orderBy(desc(MailTables.capturedMail.sentAt))
    .limit(50)
    .pipe(Effect.orDie);

  return rows.map(capturedOf);
});

/** How long one mail may take, every try included. A sign-up waits for its code mail. */
export const sendTimeout = Duration.seconds(10);

// RFC 5321 makes a 4yz reply transient, and a dropped connection may take the mail on a new one. A
// server that went silent stays so, and trying it again would only keep the sign-up waiting.
const isTransient = (error: SendFailed) =>
  error.responseCode === undefined
    ? error.code === "ECONNECTION" || error.code === "ESOCKET"
    : error.responseCode >= 400 && error.responseCode < 500;

// RFC 3463's permanent statuses that say the destination doesn't exist: no such mailbox, no such
// domain, moved without a forwarding address, and a domain that takes no mail (RFC 7505).
const noSuchDestination = new Set(["5.1.1", "5.1.2", "5.1.6", "5.1.10"]);

/**
 * The recipient's address takes no mail: a permanent reply to RCPT TO whose status says the
 * destination doesn't exist. Any other refusal, such as 5.7.1 for relaying denied, 5.1.8 for our
 * sender's domain, or any 4xx, may be the relay's or ours.
 */
export const refusedRecipient = (error: SendFailed) =>
  error.command === "RCPT TO" &&
  error.responseCode !== undefined &&
  error.responseCode >= 500 &&
  error.status !== undefined &&
  noSuchDestination.has(error.status);

/** Tries `attempt` up to three times while it fails transiently, and gives up after `sendTimeout`. */
export const retried = (attempt: Effect.Effect<void, SendFailed>) =>
  attempt.pipe(
    Effect.retry({ while: isTransient, times: 2, schedule: Schedule.exponential("500 millis") }),
    Effect.timeoutOrElse({
      duration: sendTimeout,
      orElse: () => Effect.fail(SendFailed.make({ code: "timeout" })),
    }),
  );

/** Sends over SMTP. The URL carries the credentials, as in `smtps://user:password@host:465`. */
export const layerSmtp = (url: Redacted.Redacted, from: string) =>
  Layer.effect(Service)(
    Effect.gen(function* () {
      // Nodemailer waits minutes for a silent server, and keeps a socket that `retried` gave up on
      // open as long. Query parameters in the URL still override these.
      const timeout = Duration.toMillis(sendTimeout);

      const transport = yield* Effect.acquireRelease(
        Effect.sync(() =>
          createTransport({
            url: Redacted.value(url),
            connectionTimeout: timeout,
            greetingTimeout: timeout,
            socketTimeout: timeout,
          }),
        ),
        (transport) => Effect.sync(() => transport.close()),
      );

      return make(
        Effect.fn("Mail.smtp")(function* (message: Message) {
          yield* retried(
            Effect.tryPromise({
              try: () => transport.sendMail({ from, ...message }),
              catch: (cause) => {
                const read = Option.getOrUndefined(decodeSmtpError(cause));

                return SendFailed.make({
                  code: read?.code ?? "unknown",
                  responseCode: read?.responseCode,
                  status: enhancedStatus(read?.response),
                  command: read?.command,
                });
              },
            }),
          );
        }),
      );
    }),
  );

/**
 * `MAIL_URL` decides: `capture:` keeps mail in the database, in development and preview only, and
 * anything else is an SMTP URL.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { environment } = yield* Deployment.Current;

    const { url, from } = yield* Config.all({
      url: Config.Redacted("MAIL_URL"),
      from: Config.String("MAIL_FROM"),
    });

    if (Redacted.value(url) !== "capture:") return layerSmtp(url, from);

    if (!System.isDevelopmentOrPreview(environment)) {
      return yield* CaptureNotAllowed.make({ environment });
    }

    return layerCapture;
  }),
);
