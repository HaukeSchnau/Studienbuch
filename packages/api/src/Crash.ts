import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

// What the app says about its own crashes (ADR 0053). Every field is one value of a list or matches
// a pattern, so no field can hold a sentence: no error message, content, id or address has a place
// here. The device builds reports to this schema, and the server refuses a payload that breaks it.

export * as Crash from "./Crash.ts";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

const Position = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 }));

/** Which catcher saw it. `js-fatal` ended the app; a phone's other uncaught errors are `js-error`. */
export const Kind = Schema.Literals(["js-fatal", "js-error", "rejection", "render"]);

export type Kind = typeof Kind.Type;

/** The names JavaScript, the browser, Expo and Effect give their own errors. */
export const PlatformTag = Schema.Literals([
  "AbortError",
  "AggregateError",
  "CodedError",
  "ConstraintError",
  "DataCloneError",
  "DataError",
  "EncodingError",
  "Error",
  "HttpClientError",
  "InvalidAccessError",
  "InvalidStateError",
  "NetworkError",
  "NoSuchElementError",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "NotSupportedError",
  "OperationError",
  "QuotaExceededError",
  "RangeError",
  "ReferenceError",
  "RpcClientError",
  "SchemaError",
  "SecurityError",
  "SqlError",
  "SyntaxError",
  "TimeoutError",
  "TransactionInactiveError",
  "TypeError",
  "UnknownError",
  "VersionError",
]);

/**
 * The error's class: one of the platform's, or one of ours, such as `Sync.PushFailed`. The app
 * sends one of ours only when the error is an instance of the class that has it.
 */
export const Tag = Schema.Union([
  PlatformTag,
  matching(/^[A-Z][A-Za-z]{1,31}(?:\.[A-Z][A-Za-z]{1,31}){1,2}$/u),
]);

/**
 * One of the app's own files: `bundle` on a phone, which has one, or the hash in the name of one of
 * the web export's scripts.
 */
export const File = matching(/^(?:bundle|[0-9a-f]{32})$/u);

/** A place in the code. The function's name stays out, because code can compute one. */
export const Frame = Schema.Struct({ file: File, line: Position, col: Position });

export type Frame = typeof Frame.Type;

export const maxFrames = 30;

/** A route as the router names its files, such as `/(tabs)/(noten)/noten/[courseId]`. */
export const Route = matching(/^(?=.{1,128}$)\/[\w()[\],+./-]*$/u);

export const Version = matching(/^\d{1,4}(?:\.\d{1,4}){2}$/u);

/** A git revision, or the native fingerprint that names a runtime version. */
export const Hash = matching(/^[0-9a-f]{40}$/u);

export const Build = matching(/^\d{1,10}$/u);

/** Which JavaScript ran. A browser has only the version: the file's name in a frame says the rest. */
export const Release = Schema.Struct({
  version: Version,
  revision: Schema.optional(Hash),
  runtime: Schema.optional(Hash),
  build: Schema.optional(Build),
});

export type Release = typeof Release.Type;

/** The system and its major version, and no more than "web" for a browser. */
export const Platform = matching(/^(?:ios \d{1,3}|android \d{1,3}|web)$/u);

/** An hour in UTC, such as `2026-12-11T14`. */
export const Hour = matching(/^\d{4}-\d{2}-\d{2}T\d{2}$/u);

export const Report = Schema.Struct({
  kind: Kind,
  tag: Tag,
  frames: Schema.Array(Frame).check(Schema.isMaxLength(maxFrames)),
  /** Where the app was. None before the router showed a screen. */
  route: Schema.optional(Route),
  release: Release,
  platform: Platform,
  /** How often it happened since the last send. */
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  /** The first hour it did. */
  hour: Hour,
});

export type Report = typeof Report.Type;

export const maxReports = 20;

/** What one send may hold, as JSON. 20 full reports are about 45 KB. */
export const maxBytes = 64 * 1024;

export const Payload = Schema.Struct({
  reports: Schema.Array(Report).check(Schema.isMaxLength(maxReports)),
}).check(
  // Every character a report may hold is ASCII, so the length counts bytes.
  Schema.makeFilter((payload) => JSON.stringify(payload).length <= maxBytes, {
    expected: `at most ${maxBytes} bytes`,
  }),
);

export type Payload = typeof Payload.Type;

/** This address has sent too many. The device keeps its reports and tries again later. */
export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()("Crash.RateLimited", {}) {}

export const Rpcs = RpcGroup.make(
  Rpc.make("Crash.report", { payload: Payload, error: RateLimited }),
);
