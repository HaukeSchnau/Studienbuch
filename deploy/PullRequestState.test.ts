import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { PullRequestState } from "./PullRequestState.ts";

const record = (state: string) =>
  JSON.stringify({ uri: "at://did:plc:x/org.tangled.track.ticket/7", value: { state } });

it.each([
  ["open", record("open"), "open"],
  ["closed", record("closed"), "closed"],
  ["merged", record("completed"), "closed"],
])("reads the state: %s", (_, body, state) => {
  expect(PullRequestState.parse(body)).toEqual(Option.some(state));
});

it.each([
  ["the knot doesn't find it", JSON.stringify({ error: "RecordNotFound", message: "no record" })],
  ["a state it doesn't know", record("archived")],
  ["a record without a state", JSON.stringify({ uri: "at://x", value: {} })],
  ["a record's state outside the record", JSON.stringify({ state: "closed", value: {} })],
  ["a list", "[]"],
  ["null", "null"],
  ["a page instead of JSON", "<html>502 Bad Gateway</html>"],
  ["nothing", ""],
])("says nothing when the answer isn't clear: %s", (_, body) => {
  expect(PullRequestState.parse(body)).toEqual(Option.none());
});
