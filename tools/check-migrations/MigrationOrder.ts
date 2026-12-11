// `prepare` applies migrations in name order, so an older name after main's newest breaks a
// rollback (Migrations.HistoryMismatch). drizzle-kit's snapshots must also form one chain: with two
// leaves, `reconstruct` in Schema.test.ts fails. Renaming a folder fixes the order, not the chain.

export interface Snapshot {
  readonly name: string;
  readonly id: string;
  readonly prevIds: ReadonlyArray<string>;
}

/**
 * Whether the migrations this tree adds to main's follow main's newest: each must sort after it,
 * and each must have been generated on top of the one before it, the first on top of main's newest.
 */
export function follow(added: ReadonlyArray<Snapshot>, newest: Omit<Snapshot, "prevIds"> | null) {
  const sorted = added.toSorted((a, b) => (a.name < b.name ? -1 : 1));

  if (newest === null) return { late: [], detached: null };

  const late = sorted.flatMap(({ name }) => (name <= newest.name ? [name] : []));
  let parent: Omit<Snapshot, "prevIds"> = newest;

  for (const migration of sorted) {
    if (!migration.prevIds.includes(parent.id)) {
      return { late, detached: { name: migration.name, parent: parent.name } };
    }

    parent = migration;
  }

  return { late, detached: null };
}

export * as MigrationOrder from "./MigrationOrder.ts";
