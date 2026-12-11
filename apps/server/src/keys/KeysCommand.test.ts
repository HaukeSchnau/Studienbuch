import { describe, expect, layer } from "@effect/vitest";
import { AccountKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { KeysCommand } from "./KeysCommand.ts";

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([KeysCommand.command])), {
    version: "test",
  })(["keys", ...args]);

const secret = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));

const jsonText = <S extends Schema.Top>(schema: S) =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(schema)));

const statementText = jsonText(Wrapper.Statement);
const keyText = jsonText(Schema.Uint8Array);

/** Stores a statement as `KeyStore` does, without its checks or seal, and with `publicKey`. */
const store = (statement: Wrapper.Statement, publicKey = statement.publicKey) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into key_wrapper (account_id, id, kind, credential_id, statement)
      values (${statement.accountId}, ${statement.id}, ${statement.kind}, ${statement.credentialId},
        ${yield* statementText(statement)}::jsonb
          || jsonb_build_object('publicKey', ${yield* keyText(publicKey)}::jsonb))
    `;
  });

/** A passkey wrapper of `account` from a 32-byte PRF output. */
const passkey = (account: string, fill: number) =>
  Effect.gen(function* () {
    const keys = yield* AccountKey.derive(secret(fill), account, 0);

    const { statement } = yield* Wrapper.create(
      { id: `${account}-passkey`, kind: "prf", place: "", credentialId: `${account}-credential` },
      secret(fill + 1),
      keys,
    );

    return statement;
  });

describe.skipIf(Postgres18.socket === null)("KeysCommand on PostgreSQL 18", () => {
  layer(Layer.merge(SchoolTesting.database, TestCrypto.layer("KeysCommand.test")))((it) => {
    it.effect(
      "scan-empty-prf names only the account whose passkey wrapper an empty PRF output made",
      () =>
        Effect.gen(function* () {
          yield* SchoolTesting.account("lena");
          yield* SchoolTesting.account("tom");
          yield* store(yield* passkey("tom", 10));

          // `Wrapper.create` refuses an empty secret now, so this stands in for an older build's:
          // the scan reads only the public key.
          yield* store(yield* passkey("lena", 20), yield* Wrapper.emptyPrfPublicKey("lena"));

          yield* cli(["scan-empty-prf"]);

          expect(yield* TestConsole.logLines).toEqual([
            [
              "Checked 2 passkey wrappers of 2 accounts.",
              "1 of them were made from an empty PRF output, in 1 accounts:",
              "lena",
            ].join("\n"),
          ]);
        }),
    );
  });
});
