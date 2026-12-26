import { expect, it } from "@effect/vitest";
import { Homework, Studienbuch } from "@stu/core";
import { DeviceDatabase, SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { MemoryKeychain } from "../keychain/MemoryKeychain.ts";
import { layer as open } from "./database.web.ts";
import migrations from "./migrations/migrations.js";

const moving = "20261225125139_refusals_beside_the_engines";
const ticked = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
const reopened = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const deleted = "0b7f5c1e-2d3a-4e5f-8a9b-1c2d3e4f5a6b";

const decodeTick = Schema.decodeUnknownEffect(Homework.setDone.args);

// Phones hold refused ticks and deletes that only the build before showed.
it.effect(
  "a tick and a delete the build before kept itself stand beside the engine's refusals",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const before = Object.entries(migrations.migrations).filter(([name]) => name < moving);

      yield* DeviceDatabase.migrate(Object.fromEntries(before), Studienbuch.tables);
      yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}')
    `;
      yield* sql`
      insert into homework_local_refusal (kind, homework, refusal) values
        ('HomeworkState.NotToggled', ${ticked}, ${`{"_tag":"HomeworkState.NotToggled","id":"${ticked}","done":true,"reason":"Homework.NotFound"}`}),
        ('HomeworkState.NotToggled', ${reopened}, ${`{"_tag":"HomeworkState.NotToggled","id":"${reopened}","done":false,"reason":"Homework.NotFound"}`}),
        ('HomeworkState.NotDeleted', ${deleted}, ${`{"_tag":"HomeworkState.NotDeleted","id":"${deleted}","reason":"SyncClient.Unreadable"}`})
    `;

      yield* DeviceDatabase.migrate(migrations.migrations, Studienbuch.tables);

      const moved = yield* SyncClient.refusals.run();

      const at = (key: { readonly clientId: string }) =>
        moved.find((each) => each.clientId === key.clientId);

      const tick = at(SyncClient.filed(Homework.setDone, ticked));
      const reopen = at(SyncClient.filed(Homework.setDone, reopened));
      const removal = at(SyncClient.filed(Homework.delete, deleted));

      expect(moved).toHaveLength(3);
      expect(tick?.reason._tag).toBe("Homework.NotFound");
      expect((yield* decodeTick(tick?.args)).doneOn).toBeDefined();
      expect((yield* decodeTick(reopen?.args)).doneOn).toBeUndefined();
      expect([removal?.name, removal?.args, removal?.reason._tag]).toEqual([
        Homework.delete.name,
        { notebook: "nb-lena", id: deleted },
        "SyncClient.Unreadable",
      ]);
      expect(yield* sql`select * from homework_local_refusal`).toEqual([]);
    }).pipe(
      Effect.provide(
        open({ device: "moving", name: "lena", memory: true }).pipe(
          Layer.provide(MemoryKeychain.layer()),
        ),
      ),
    ),
);
