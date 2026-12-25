import { assert, it } from "@effect/vitest";
import { CourseHistory } from "@stu/core";
import { Refusal } from "@stu/sync";
import { DeviceDatabase, DeviceSchema, SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import type { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { CourseHistoryState } from "./CourseHistoryState.ts";

// A device that holds Lena's Kurswahlen, offline, writes the notebook's copy of each once, again
// for a Kurswahl that changed, none for one that waits for the server, and not again for a copy
// the server refused.

const accountId = "course-history-lena";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const decodeHistory = DeviceSchema.decodeView(CourseHistory.Row);

const encodeReason = Schema.encodeSync(Schema.fromJsonString(Refusal.NotAllowed));

const encodeArgs = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(CourseHistory.keep.args)),
);

const winter = { termId: "2026-1", gradeLevel: 11, classId: "11.2", courseIds: ["de", "ma"] };

const summer = { termId: "2026-2", gradeLevel: 11, courseIds: ["ma"] };

const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('nb-tom', 'notebook', 'owner', 1)
  `;

  const rows = [
    ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
    ["nb-lena", "Enrollment", winter.termId, winter],
    ["nb-lena", "Enrollment", summer.termId, summer],
    // Another notebook's Kurswahl, which Lena's copy never takes.
    ["nb-tom", "Enrollment", "2026-1", { termId: "2026-1", gradeLevel: 12, courseIds: ["ku"] }],
  ] as const;

  for (const [space, table, id, data] of rows) {
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `;
  }
});

const terms = (copies: ReadonlyArray<CourseHistoryState.Copy>) => copies.map((each) => each.termId);

it.effect("writes each Kurswahl's copy once, and a refused copy not again", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    // Signed in on a public computer, so the engine keeps its data in memory.
    yield* AtomRegistry.getResult(
      registry,
      Atom.runtime(AccountEngine.device).atom(
        Effect.flatMap(SessionStore.Service, (store) =>
          store.signedIn({ accountId, token: Redacted.make("token"), demo: false }, true),
        ),
      ),
    );

    const runtime = Atom.runtime(AccountEngine.app(accountId));
    registry.mount(runtime);

    const onEngine = <A, E>(
      effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient | EngineScope.Service>,
    ) => AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

    yield* onEngine(seed);

    const owed = onEngine(CourseHistoryState.owed.run());
    const first = yield* owed;

    assert.deepStrictEqual(terms(first), ["2026-1", "2026-2"]);
    yield* onEngine(CourseHistoryState.write(first));
    assert.deepStrictEqual(terms(yield* owed), []);

    const [history] = yield* onEngine(
      Effect.flatMap(DeviceDatabase.make, (db) =>
        Effect.flatMap(db.select().from(Device.CourseHistory), decodeHistory),
      ),
    );

    assert.deepStrictEqual<unknown>(history?.enrollments, [winter, summer]);

    // A summer choice that waits for the server isn't copied: the server may still refuse it.
    yield* onEngine(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`
          insert into pending_row (space, tbl, id, data)
          values ('nb-lena', 'Enrollment', '2026-2', ${json({ ...summer, courseIds: ["ku"] })})
        `,
      ),
    );
    assert.deepStrictEqual(terms(yield* owed), []);

    // Lena changes the winter's courses (Profil & Kurse bearbeiten), and the server refuses that
    // copy: it doesn't go out again, but her next change does.
    const chooseWinter = (courseIds: ReadonlyArray<string>) =>
      onEngine(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            update base_row set data = ${json({ ...winter, courseIds })}
            where space = 'nb-lena' and id = '2026-1'
          `,
        ),
      );

    yield* chooseWinter(["ma"]);
    const [changed] = yield* owed;

    assert.isDefined(changed);
    yield* onEngine(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`
          insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
          values ('other-client', 1, ${CourseHistory.keep.name}, 1, ${encodeArgs(changed)}, 0,
            ${encodeReason(Refusal.NotAllowed.make({ space: "nb-lena" }))})
        `,
      ),
    );
    assert.deepStrictEqual(terms(yield* owed), []);

    yield* chooseWinter(["de"]);
    assert.deepStrictEqual(terms(yield* owed), ["2026-1"]);

    const waiting = yield* onEngine(SyncClient.pending.run());

    assert.deepStrictEqual(
      waiting.map((command) => command.name),
      [CourseHistory.keep.name, CourseHistory.keep.name],
    );
  }).pipe(Effect.scoped),
);
