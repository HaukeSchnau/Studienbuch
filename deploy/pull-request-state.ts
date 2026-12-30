// Prints whether a pull request is "open" or "closed", merged ones included, and fails when the knot
// doesn't say: reconcile-previews (.calder/ci.ts) destroys a closed one's preview.
// Usage: node pull-request-state.ts <number>
import * as Option from "effect/Option";
import { PullRequestState } from "./PullRequestState.ts";

const [number] = process.argv.slice(2);

if (number === undefined || !/^[1-9]\d*$/.test(number)) {
  console.error("usage: pull-request-state <number>");
  process.exit(2);
}

const query = new URLSearchParams({
  repo: "did:plc:657465f6mbsntwsspjfbazwy",
  collection: "org.tangled.track.ticket",
  rkey: number,
});

const response = await fetch(`https://knot.schnau.dev/xrpc/com.atproto.repo.getRecord?${query}`, {
  signal: AbortSignal.timeout(30_000),
});

const state = response.ok ? PullRequestState.parse(await response.text()) : Option.none();

if (Option.isNone(state)) {
  console.error(`the knot didn't say (HTTP ${response.status})`);
  process.exit(1);
}

console.log(state.value);
