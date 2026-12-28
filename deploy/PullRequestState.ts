import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Gitea answers with the pull request, which is "closed" also once it merged. */
const GiteaPullRequest = Schema.Struct({
  state: Schema.Literals(["open", "closed"]),
  value: Schema.optionalKey(Schema.Never),
});

/** Tangled answers with the pull request's record, which is "completed" once it merged. */
const TangledRecord = Schema.Struct({
  value: Schema.Struct({ state: Schema.Literals(["open", "closed", "completed"]) }),
});

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([TangledRecord, GiteaPullRequest])),
);

/** Whether a forge's answer says a pull request is open or closed, or nothing when it doesn't say. */
export const parse = (body: string) =>
  decode(body).pipe(
    Option.map((answer) => ((answer.value ?? answer).state === "open" ? "open" : "closed")),
  );

export * as PullRequestState from "./PullRequestState.ts";
