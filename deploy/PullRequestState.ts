import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The pull request's record, which is "completed" once it merged. */
const PullRequestRecord = Schema.Struct({
  value: Schema.Struct({ state: Schema.Literals(["open", "closed", "completed"]) }),
});

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(PullRequestRecord));

/** Whether the knot's answer says a pull request is open or closed, or nothing when it doesn't say. */
export const parse = (body: string) =>
  decode(body).pipe(Option.map(({ value }) => (value.state === "open" ? "open" : "closed")));

export * as PullRequestState from "./PullRequestState.ts";
