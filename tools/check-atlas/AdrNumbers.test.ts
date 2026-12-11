import { expect, it } from "@effect/vitest";

import { AdrNumbers } from "./AdrNumbers.ts";

it("reports each number two ADR files share, and ignores XXXX- drafts", () => {
  const names = [
    "0032-tsrs-type-checks.md",
    "0033-previews-are-best-effort.md",
    "0033-a-device-is-a-session.md",
    "0034-blob-sync.md",
    "XXXX-a-draft.md",
    "XXXX-another-draft.md",
  ];

  expect(AdrNumbers.shared(names)).toEqual([
    "0033: 0033-a-device-is-a-session.md, 0033-previews-are-best-effort.md",
  ]);
});
