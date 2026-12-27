// Prints whether a pull request is "open" or "closed", merged ones included, and fails when the forge
// doesn't say: reconcile-previews (.calder/ci.ts) destroys a closed one's preview.
// Usage: node pull-request-state.ts <number>
import * as Option from "effect/Option";
import { PullRequestState } from "./PullRequestState.ts";

const [number] = process.argv.slice(2);

if (number === undefined || !/^[1-9]\d*$/.test(number)) {
  console.error("usage: pull-request-state <number>");
  process.exit(2);
}

// On Tangled: https://knot.schnau.dev/xrpc/com.atproto.repo.getRecord with the repository's DID as
// `repo`, `collection=org.tangled.track.ticket` and the number as `rkey`.
const response = await fetch(
  `https://git.schnau.dev/api/v1/repos/schnau/Studienbuch/pulls/${number}`,
  { signal: AbortSignal.timeout(30_000) },
);

const state = response.ok ? PullRequestState.parse(await response.text()) : Option.none();

if (Option.isNone(state)) {
  console.error(`the forge didn't say (HTTP ${response.status})`);
  process.exit(1);
}

console.log(state.value);
