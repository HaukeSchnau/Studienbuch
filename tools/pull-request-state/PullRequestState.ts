export type PullRequestState = "open" | "closed";

const json = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
};

const stateIn = (value: unknown): unknown =>
  typeof value === "object" && value !== null && "state" in value ? value.state : undefined;

/**
 * What a forge's answer says about a pull request, or nothing when it doesn't say. Gitea answers with
 * the pull request, whose `state` is "open" or "closed", also once it merged. Tangled answers with
 * its record, whose `value.state` is "completed" once it merged.
 */
export const parse = (body: string): PullRequestState | undefined => {
  const answer = json(body);
  const record = typeof answer === "object" && answer !== null && "value" in answer;
  const state = record ? stateIn(answer.value) : stateIn(answer);
  if (state === "open") return "open";
  if (state === "closed" || (record && state === "completed")) return "closed";
  return undefined;
};
