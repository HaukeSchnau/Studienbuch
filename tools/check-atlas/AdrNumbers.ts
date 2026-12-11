// Two open PRs that each add the next ADR pass their checks alone. The merge train runs CI on
// their merged result, where this check sees both files.
const NUMBERED = /^\d{4}-.*\.md$/u;

/** The ADR numbers that more than one file in `docs/adr/` uses, each with its files, sorted. */
export function shared(names: ReadonlyArray<string>): ReadonlyArray<string> {
  const byNumber = Map.groupBy(
    names.filter((name) => NUMBERED.test(name)),
    (name) => name.slice(0, 4),
  );

  return [...byNumber]
    .flatMap(([number, files]) =>
      files.length > 1 ? [`${number}: ${files.toSorted().join(", ")}`] : [],
    )
    .toSorted();
}

export * as AdrNumbers from "./AdrNumbers.ts";
