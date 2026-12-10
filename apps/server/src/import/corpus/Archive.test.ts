import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Age from "age-encryption";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeURL from "node:url";
import { TinySchool } from "../evaluation/TinySchool.ts";
import { Archive } from "./Archive.ts";
import { Corpus } from "./Corpus.ts";

layer(NodeServices.layer)("Archive", (it) => {
  it.effect("opens for its recipient only, and gives back the corpus it packed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const identity = yield* Effect.promise(() => Age.generateIdentity());
      const recipient = yield* Effect.promise(() => Age.identityToRecipient(identity));
      const stranger = yield* Effect.promise(() => Age.generateIdentity());

      yield* Corpus.write(path.join(root, "corpus"), TinySchool.corpus);
      yield* Archive.pack(path.join(root, "corpus"), path.join(root, "corpus.age"), recipient);

      const sealed = yield* fs.readFileString(path.join(root, "corpus.age"), "latin1");

      assert.isTrue(sealed.startsWith("age-encryption.org/v1"));
      assert.notInclude(sealed, "Lehrkraft");

      yield* Archive.unpack(path.join(root, "corpus.age"), path.join(root, "out"), [identity]);
      assert.deepStrictEqual(yield* Corpus.read(path.join(root, "out")), TinySchool.corpus);

      const refused = yield* Effect.flip(
        Archive.unpack(path.join(root, "corpus.age"), path.join(root, "nope"), [stranger]),
      );

      assert.deepStrictEqual(
        refused._tag === "Archive.ArchiveFailed" ? refused.reason : refused._tag,
        "no identity opens the archive",
      );
    }),
  );

  // Every SOPS file and its history open with the agents' and the admin key, so signing day can
  // destroy neither; it destroys the corpus key, which must be an archive's only recipient.
  it.effect("seals for the corpus key alone by default, which no .sops.yaml recipient is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const sops = NodeURL.fileURLToPath(new URL("../../../../../.sops.yaml", import.meta.url));
      const sopsRecipients = (yield* fs.readFileString(sops)).match(/age1[0-9a-z]+/gu) ?? [];

      yield* Corpus.write(path.join(root, "corpus"), TinySchool.corpus);
      yield* Archive.pack(path.join(root, "corpus"), path.join(root, "corpus.age"));

      const sealed = yield* fs.readFileString(path.join(root, "corpus.age"), "latin1");
      const header = sealed.slice(0, sealed.indexOf("\n---")).split("\n");

      assert.lengthOf(
        header.filter((line) => line.startsWith("-> ")),
        1,
      );
      assert.isNotEmpty(sopsRecipients);
      assert.notInclude(sopsRecipients, Archive.recipient);
    }),
  );
});
