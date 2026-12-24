import { describe, expect, layer } from "@effect/vitest";
import { SpaceKey } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Bounds } from "../protocol/Bounds.ts";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Pull } from "./Pull.ts";
import { Push } from "./Push.ts";
import { Spaces } from "./Spaces.ts";
import { SyncEpoch } from "./SyncEpoch.ts";

const decodeKeyBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));

const at = DateTime.makeUnsafe(0);
const { contract } = Fixture.definition;

type School = Effect.Success<ReturnType<typeof Fixture.school>>;

const push = (account: string, clientId: string, commands: ReadonlyArray<Command.Any>) =>
  Effect.flatMap(Push.Service, (service) =>
    service.push(account, { clientId, syncEpoch: null, contract, commands }),
  );

const pull = (
  account: string,
  clientId: string,
  settledMutationId = 0,
  cursors: ReadonlyArray<typeof Protocol.Cursor.Type> = [],
) =>
  Effect.flatMap(Pull.Service, (service) =>
    service.pull(account, {
      clientId,
      syncEpoch: null,
      contract,
      cursors,
      settledMutationId,
      limit: 1000,
    }),
  );

/** What a push answered, as tags: an outcome's, a refusal's, or the error's. */
const answer = <R>(effect: Effect.Effect<Protocol.PushResponse, { readonly _tag: string }, R>) =>
  effect.pipe(
    Effect.map(({ lastMutationId, outcomes }) => ({
      lastMutationId,
      outcomes: outcomes.map((outcome) =>
        outcome._tag === "Rejected"
          ? `${outcome.mutationId} ${outcome.reason._tag}`
          : `${outcome.mutationId} ${outcome._tag}`,
      ),
    })),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const enroll = (
  mutationId: number,
  world: School,
  args: {
    readonly notebook?: string;
    readonly school?: string;
    readonly courseIds?: ReadonlyArray<string>;
  },
) =>
  Command.Mutate.make({
    mutationId,
    name: Fixture.setEnrollment.name,
    version: 1,
    args: {
      notebook: args.notebook ?? world.lena.notebook,
      school: args.school ?? world.school,
      termId: world.term,
      courseIds: args.courseIds ?? [],
    },
    at,
  });

const seal = (
  mutationId: number,
  writes: ReadonlyArray<Command.SealedWrite>,
  boxes: Command.Seal["boxes"] = [],
  links: Command.Seal["links"] = [],
) => Command.Seal.make({ mutationId, at, writes, boxes, links });

const write = (
  space: string,
  id: string,
  author: string,
  options: {
    readonly base?: Command.Base;
    readonly keyEpoch?: number;
    readonly ct?: Uint8Array | null;
    readonly format?: number;
    readonly suite?: number;
  } = {},
): Command.SealedWrite => ({
  space,
  id,
  base: options.base ?? Command.Absent.make({}),
  envelope: Fixture.envelope(author, options.keyEpoch, options.format, options.suite),
  ct: options.ct === undefined ? new Uint8Array(32) : options.ct,
});

/** Opens key epoch 0 of the student's notebook, as the first device does with its first write. */
const openNotebook = (student: School["lena"], clientId: string) =>
  Effect.flatMap(Fixture.keyBox(student.notebook, student.account), (box) =>
    push(student.account, clientId, [
      seal(1, [write(student.notebook, `${clientId}-first`, student.account)], [box]),
    ]),
  );

describe.skipIf(Postgres18.socket === null)("Push on PostgreSQL 18", () => {
  layer(Fixture.server)((it) => {
    it.effect(
      "a re-sent push reports its earlier outcomes, and a gap, a foreign client or a different command under a used id fails it",
      () =>
        Effect.gen(function* () {
          const world = yield* Fixture.school("resend");
          const { lena, tom } = world;

          const commands = [
            enroll(1, world, { courseIds: ["ma"] }),
            enroll(2, world, { courseIds: ["no-such-course"] }),
          ];

          const reasons = (response: Protocol.PushResponse) =>
            response.outcomes.flatMap((outcome) =>
              outcome._tag === "Rejected" ? [outcome.reason] : [],
            );

          const sent = yield* push(lena.account, "resend-c1", commands);
          const resent = yield* push(lena.account, "resend-c1", commands);
          const first = yield* answer(Effect.succeed(sent));

          expect(first).toEqual({
            lastMutationId: 2,
            outcomes: ["1 Applied", "2 Enrollment.UnknownCourse"],
          });

          expect(yield* answer(Effect.succeed(resent))).toEqual(first);

          // The command log keeps a refusal's tag only, since its fields repeat what was sent.
          expect(
            [sent, resent].map((response) =>
              reasons(response).map((reason) => Object.keys(reason)),
            ),
          ).toEqual([[["_tag", "courseId"]], [["_tag"]]]);

          // The same command with its keys in another order, then a different command under its
          // id, as from a device whose database went back to before it sent the first.
          const reordered = Command.Mutate.make({
            mutationId: 1,
            name: Fixture.setEnrollment.name,
            version: 1,
            args: {
              courseIds: ["ma"],
              termId: world.term,
              school: world.school,
              notebook: lena.notebook,
            },
            at,
          });

          expect(yield* answer(push(lena.account, "resend-c1", [reordered]))).toEqual({
            lastMutationId: 2,
            outcomes: ["1 Applied"],
          });

          expect(
            yield* answer(
              push(lena.account, "resend-c1", [enroll(1, world, { courseIds: ["de"] })]),
            ),
          ).toBe("Sync.ClientUnknown");
          expect(yield* answer(push(lena.account, "resend-c1", [enroll(4, world, {})]))).toBe(
            "Sync.OutOfOrder",
          );
          expect(yield* answer(push(tom.account, "resend-c1", [enroll(3, world, {})]))).toBe(
            "Sync.ClientUnknown",
          );
          // A client the server never saw can't start at 2: it forgot the client's earlier commands.
          expect(yield* answer(push(lena.account, "resend-c2", [enroll(2, world, {})]))).toBe(
            "Sync.ClientUnknown",
          );

          const refusals = (settled: number) =>
            Effect.map(pull(lena.account, "resend-c1", settled), (response) =>
              response.refusals.map(({ mutationId, reason }) => `${mutationId} ${reason._tag}`),
            );

          expect([yield* refusals(0), yield* refusals(2)]).toEqual([
            ["2 Enrollment.UnknownCourse"],
            [],
          ]);
        }),
    );

    it.effect("a readable command runs again on the server, which refuses what it may not do", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("mutate");
        const other = yield* Fixture.school("mutate-other");
        const { lena, tom } = world;
        const [ma, de] = [world.courseSpace("ma"), world.courseSpace("de")];

        const outcomes = yield* answer(
          push(lena.account, "mutate-c1", [
            enroll(1, world, { courseIds: world.courses }),
            // Another school's term and courses: Lena's Tx doesn't see that school's rows.
            enroll(2, world, { school: other.school, courseIds: other.courses }),
            enroll(3, world, { notebook: tom.notebook }),
            enroll(4, world, { notebook: world.school }),
            Command.Mutate.make({
              mutationId: 5,
              name: "homework.create",
              version: 1,
              args: {},
              at,
            }),
            Command.Mutate.make({
              mutationId: 6,
              name: "enrollment.set",
              version: 1,
              args: {},
              at,
            }),
            Command.Mutate.make({
              mutationId: 7,
              name: "enrollment.set",
              version: 2,
              args: {},
              at,
            }),
            enroll(8, world, {}),
          ]),
        );

        expect(outcomes).toEqual({
          lastMutationId: 6,
          outcomes: [
            "1 Applied",
            "2 Enrollment.UnknownTerm",
            `3 Sync.NotMember`,
            "4 Sync.NotAllowed",
            // A sealed mutator isn't a readable command's.
            "5 Sync.UnknownMutator",
            "6 Sync.InvalidArgs",
            // A newer app than this server: the batch stops and the command waits.
            "7 Retry",
          ],
        });

        const { spaces } = yield* pull(lena.account, "mutate-c1");

        expect(spaces.map(({ id, role }) => `${id} ${role}`)).toEqual([
          `${de} reader`,
          `${lena.notebook} owner`,
          `${ma} reader`,
          `${world.school} reader`,
        ]);
      }),
    );

    it.effect("a readable command's roles are checked on the rows it wrote, as on the device", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("written");
        const { lena, tom } = world;
        yield* (yield* Spaces.Service).addMember(lena.notebook, tom.account, "guest");

        const visit = (mutationId: number, enrollment: "keep" | "put" | "remove") =>
          Command.Mutate.make({
            mutationId,
            name: Fixture.visit.name,
            version: 1,
            args: { notebook: lena.notebook, school: world.school, termId: world.term, enrollment },
            at,
          });

        expect([
          yield* answer(
            push(lena.account, "written-c1", [
              visit(1, "put"),
              enroll(2, world, { courseIds: ["ma"] }),
            ]),
          ),
          yield* answer(
            push(tom.account, "written-c2", [
              visit(1, "keep"),
              visit(2, "put"),
              visit(3, "remove"),
            ]),
          ),
        ]).toEqual([
          // The school is declared and only read.
          { lastMutationId: 2, outcomes: ["1 Applied", "2 Applied"] },
          // A guest may write a visit, never an enrollment, and a delete is a write.
          { lastMutationId: 3, outcomes: ["1 Applied", "2 Sync.NotAllowed", "3 Sync.NotAllowed"] },
        ]);

        // The role check runs after the mutator wrote, so a refused run must leave nothing behind.
        const { patches } = yield* pull(lena.account, "written-c1", 2);
        const notebook = patches.find((patch) => patch.space === lena.notebook);

        expect(notebook?.ops.map((op) => `${op.tbl}/${op.id} ${op.version}`)).toEqual([
          `Visit/${lena.account} 1`,
          `Enrollment/${world.term} 2`,
          `Visit/${tom.account} 3`,
        ]);
        expect(notebook?.to).toBe(3);
        expect(notebook?.ops[1]?.row).toEqual(
          Protocol.Readable.make({ data: { courseIds: ["ma"], termId: world.term } }),
        );
      }),
    );

    it.effect(
      "each Seal check refuses with its tag, in order, and Stale keeps the last mutation id",
      () =>
        Effect.gen(function* () {
          const { lena, tom, school } = yield* Fixture.school("checks");
          yield* openNotebook(lena, "checks-open");
          const large = new Uint8Array(Command.maxSealedBytes + 1);

          // Tom is a guest in Lena's notebook: he reads it and may write nothing there.
          yield* (yield* Spaces.Service).addMember(lena.notebook, tom.account, "guest");
          // Opening epoch 1 takes one box per member, the guest's included.
          const nextBox = yield* Fixture.keyBox(lena.notebook, lena.account, { keyEpoch: 1 });

          const guestBox = yield* Fixture.keyBox(lena.notebook, tom.account, {
            author: lena.account,
            keyEpoch: 1,
          });

          const badBox = Fixture.alteredBox(nextBox, { format: 2 });
          const link = yield* Fixture.historyLink(lena.notebook, lena.account);
          const badLink = Fixture.alteredLink(link, { format: 2 });

          const forgedLink = Fixture.alteredLink(link, {
            signature: Fixture.forged(link.signature),
          });

          const bad = { ct: large, format: 2 };

          // Each case breaks its own check and every later one, so only the order decides the answer.
          const cases = [
            [
              "NotMember: another author",
              lena,
              seal(1, [write(lena.notebook, "a", tom.account, bad)]),
            ],
            [
              "NotMember: another notebook",
              lena,
              seal(1, [write(tom.notebook, "b", lena.account, bad)]),
            ],
            [
              "NotAllowed: a readable space",
              lena,
              seal(1, [write(school, "c", lena.account, bad)]),
            ],
            [
              "NotAllowed: a guest's role",
              tom,
              seal(1, [write(lena.notebook, "c", tom.account, bad)]),
            ],
            [
              "Stale: an old key epoch",
              lena,
              seal(1, [write(lena.notebook, "d", lena.account, { ...bad, keyEpoch: 1 })]),
            ],
            [
              "Stale: a moved row",
              lena,
              seal(1, [write(lena.notebook, "checks-open-first", lena.account, bad)]),
            ],
            [
              "BadEnvelope: an unknown format",
              lena,
              seal(1, [write(lena.notebook, "f", lena.account, bad)]),
            ],
            [
              "BadEnvelope: an unknown suite",
              lena,
              seal(1, [write(lena.notebook, "f", lena.account, { ct: large, suite: 9 })]),
            ],
            ["BadEnvelope: a key box's format", lena, seal(1, [], [badBox, guestBox])],
            [
              "BadEnvelope: a history link's format",
              lena,
              seal(1, [], [nextBox, guestBox], [badLink]),
            ],
            [
              "BadEnvelope: a forged history link",
              lena,
              seal(
                1,
                [write(lena.notebook, "h", lena.account, { ct: large, keyEpoch: 1 })],
                [nextBox, guestBox],
                [forgedLink],
              ),
            ],
            ["TooLarge", lena, seal(1, [write(lena.notebook, "g", lena.account, { ct: large })])],
          ] as const;

          const answers = [];

          for (const [name, student, command] of cases) {
            answers.push([name, yield* answer(push(student.account, `checks-${name}`, [command]))]);
          }

          const refused = (tag: string) => ({ lastMutationId: 1, outcomes: [`1 ${tag}`] });
          const stale = { lastMutationId: 0, outcomes: ["1 Stale"] };

          expect(answers).toEqual([
            ["NotMember: another author", refused("Sync.NotMember")],
            ["NotMember: another notebook", refused("Sync.NotMember")],
            ["NotAllowed: a readable space", refused("Sync.NotAllowed")],
            ["NotAllowed: a guest's role", refused("Sync.NotAllowed")],
            ["Stale: an old key epoch", stale],
            ["Stale: a moved row", stale],
            ["BadEnvelope: an unknown format", refused("Sync.BadEnvelope")],
            ["BadEnvelope: an unknown suite", refused("Sync.BadEnvelope")],
            ["BadEnvelope: a key box's format", refused("Sync.BadEnvelope")],
            ["BadEnvelope: a history link's format", refused("Sync.BadEnvelope")],
            ["BadEnvelope: a forged history link", refused("Sync.BadEnvelope")],
            ["TooLarge", refused("Sync.TooLarge")],
          ]);
        }),
    );

    it.effect("bounds refuse a command, and the command log keeps nothing it can't read", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("bounds");
        const { lena } = world;
        const sql = yield* SqlClient.SqlClient;

        const outcomes = yield* answer(
          push(lena.account, "bounds-c1", [
            // Homework sent as a readable command, by a modified app.
            Command.Mutate.make({
              mutationId: 1,
              name: "homework.create",
              version: 1,
              args: { title: "MARKER-unknown" },
              at,
            }),
            Command.Mutate.make({
              mutationId: 2,
              name: "enrollment.set",
              version: 1,
              args: { title: "MARKER-undecodable" },
              at,
            }),
            enroll(3, world, { courseIds: ["MARKER\u0000nul"] }),
            seal(
              4,
              Array.from({ length: Bounds.maxSealedWrites + 1 }, (_, index) =>
                write(lena.notebook, `row-${index}`, lena.account),
              ),
            ),
            seal(
              5,
              [],
              [
                Fixture.alteredBox(yield* Fixture.keyBox(lena.notebook, lena.account), {
                  space: "",
                }),
              ],
            ),
            // Neither the version nor the name fits the log's columns.
            Command.Mutate.make({
              mutationId: 6,
              name: "enrollment.set",
              version: Bounds.maxVersion + 1,
              args: {},
              at,
            }),
            Command.Mutate.make({
              mutationId: 7,
              name: "MARKER\u0000name",
              version: 1,
              args: {},
              at,
            }),
            // A field the mutator's codec drops, which the log must drop too.
            Command.Mutate.make({
              mutationId: 8,
              name: Fixture.setEnrollment.name,
              version: 1,
              args: {
                notebook: lena.notebook,
                school: world.school,
                termId: world.term,
                courseIds: [],
                studentName: "MARKER-extra",
              },
              at,
            }),
            // A Kurswahl for a notebook Lena doesn't read, such as hers at a school that left.
            enroll(9, world, { notebook: world.tom.notebook, courseIds: ["MARKER-not-hers"] }),
            // A mutator's name the server doesn't know, which the refusal repeats to the device.
            Command.Mutate.make({ mutationId: 10, name: "MARKER-name", version: 1, args: {}, at }),
          ]),
        );

        const logged = yield* sql<{ readonly row: string; readonly spaces: string | null }>`
          select concat_ws(' ', name, version, detail::text, reason::text) as row,
            space_ids::text as spaces
          from command_log where client_id = 'bounds-c1'
          order by mutation_id
        `;

        expect(outcomes).toEqual({
          lastMutationId: 10,
          outcomes: [
            "1 Sync.UnknownMutator",
            "2 Sync.InvalidArgs",
            "3 Sync.InvalidArgs",
            "4 Sync.TooLarge",
            "5 Sync.BadEnvelope",
            "6 Sync.InvalidArgs",
            "7 Sync.InvalidArgs",
            "8 Applied",
            "9 Sync.NotMember",
            "10 Sync.UnknownMutator",
          ],
        });

        expect(logged).toHaveLength(10);
        expect(logged.filter(({ row }) => row.includes("MARKER"))).toEqual([]);
        // Only the arguments it keeps name their spaces, so they can go when the school leaves.
        expect(logged.map(({ spaces }) => spaces)).toEqual([
          ...Array.from({ length: 7 }, () => null),
          `{${lena.notebook}}`,
          null,
          null,
        ]);
      }),
    );

    it.effect(
      "a re-run's Tx refusal is refused, and a mutator's defect or a database failure waits",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("failures");
          const sql = yield* SqlClient.SqlClient;

          const create = (mutationId: number, termId: string) =>
            Command.Mutate.make({
              mutationId,
              name: Fixture.createEnrollment.name,
              version: 1,
              args: { notebook: lena.notebook, termId },
              at,
            });

          const crash = Command.Mutate.make({
            mutationId: 3,
            name: Fixture.crash.name,
            version: 1,
            args: { notebook: lena.notebook },
            at,
          });

          const first = yield* answer(
            push(lena.account, "failures-c1", [create(1, "winter"), create(2, "winter"), crash]),
          );

          // Without its command log the server can't record anything, so the command waits.
          yield* sql`alter table command_log rename to command_log_away`;
          const broken = yield* answer(push(lena.account, "failures-c1", [create(3, "summer")]));
          yield* sql`alter table command_log_away rename to command_log`;
          const healed = yield* answer(push(lena.account, "failures-c1", [create(3, "summer")]));

          expect([first, broken, healed]).toEqual([
            { lastMutationId: 2, outcomes: ["1 Applied", "2 Tx.RowExists", "3 Retry"] },
            { lastMutationId: 2, outcomes: ["3 Retry"] },
            { lastMutationId: 3, outcomes: ["3 Applied"] },
          ]);
        }),
    );

    it.effect("two connections of one device that send one refused command record it once", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("race");
        const sql = yield* SqlClient.SqlClient;
        const refused = enroll(1, world, { courseIds: ["no-such-course"] });

        const answers = yield* Effect.all(
          Array.from({ length: 4 }, () => answer(push(world.lena.account, "race-c1", [refused]))),
          { concurrency: "unbounded" },
        );

        const logged = yield* sql`select 1 from command_log where client_id = 'race-c1'`;

        expect(answers).toEqual(
          Array.from({ length: 4 }, () => ({
            lastMutationId: 1,
            outcomes: ["1 Enrollment.UnknownCourse"],
          })),
        );

        expect(logged).toHaveLength(1);
      }),
    );

    it.effect("a notebook's key epoch 0 opens once, with one box for each member", () =>
      Effect.gen(function* () {
        const { lena, tom } = yield* Fixture.school("epochs");
        const box = yield* Fixture.keyBox(lena.notebook, lena.account);
        const tomsBox = yield* Fixture.keyBox(lena.notebook, tom.account, { author: lena.account });

        const outcomes = [
          // No epoch yet, and no box to open one.
          yield* answer(
            push(lena.account, "epochs-a", [seal(1, [write(lena.notebook, "x", lena.account)])]),
          ),
          // A box for someone who isn't a member.
          yield* answer(push(lena.account, "epochs-b", [seal(1, [], [box, tomsBox])])),
          yield* answer(
            push(lena.account, "epochs-c", [
              seal(1, [write(lena.notebook, "x", lena.account)], [box]),
            ]),
          ),
          // A second device opened epoch 0 offline too: it pulls, takes the box and seals again.
          yield* answer(
            push(lena.account, "epochs-d", [
              seal(1, [write(lena.notebook, "y", lena.account)], [box]),
            ]),
          ),
          yield* answer(
            push(lena.account, "epochs-d", [seal(1, [write(lena.notebook, "y", lena.account)])]),
          ),
          // A command whose replay failed on the device uses up its id with an empty Seal.
          yield* answer(push(lena.account, "epochs-d", [seal(2, [])])),
        ];

        expect(outcomes).toEqual([
          { lastMutationId: 0, outcomes: ["1 Stale"] },
          { lastMutationId: 0, outcomes: ["1 Stale"] },
          { lastMutationId: 1, outcomes: ["1 Applied"] },
          { lastMutationId: 0, outcomes: ["1 Stale"] },
          { lastMutationId: 1, outcomes: ["1 Applied"] },
          { lastMutationId: 2, outcomes: ["2 Applied"] },
        ]);

        const { spaces, patches } = yield* pull(lena.account, "epochs-d", 2);
        const notebook = patches.find((patch) => patch.space === lena.notebook);

        expect(spaces.find((space) => space.id === lena.notebook)?.keyEpoch).toBe(0);
        expect(notebook?.ops.map((op) => `${op.tbl}/${op.id} ${op.row._tag}`)).toEqual([
          "/x Sealed",
          `${Protocol.keyBoxTable}/${Protocol.keyBoxId(box)} Readable`,
          "/y Sealed",
        ]);

        // A device reads the box back exactly as it sent it.
        const keyRow = notebook?.ops.find((op) => op.tbl === Protocol.keyBoxTable)?.row;

        expect(keyRow?._tag === "Readable" ? yield* decodeKeyBox(keyRow.data) : null).toEqual(box);
      }),
    );

    it.effect(
      "a forged key box is refused, one of a missing or older key record waits for keys, and none is stored",
      () =>
        Effect.gen(function* () {
          const { lena, school } = yield* Fixture.school("signatures");
          const spaces = yield* Spaces.Service;
          const sql = yield* SqlClient.SqlClient;
          // Ida's first device hasn't published her key record yet.
          const ida = { account: "signatures-ida", notebook: "signatures-ida-notebook" };
          yield* spaces.create(ida.notebook, Fixture.Notebook, { parent: school });
          yield* spaces.addMember(ida.notebook, ida.account, "owner");
          const box = yield* Fixture.keyBox(lena.notebook, lena.account);
          const forged = Fixture.alteredBox(box, { signature: Fixture.forged(box.signature) });

          const opening = (
            student: { readonly account: string; readonly notebook: string },
            clientId: string,
            keyBox: typeof box,
          ) =>
            answer(
              push(student.account, clientId, [
                seal(1, [write(student.notebook, "x", student.account)], [keyBox]),
              ]),
            );

          const forgedSignature = yield* opening(lena, "signatures-a", forged);

          // The batch stops at the first command that waits for keys.
          const noRecord = yield* answer(
            push(ida.account, "signatures-b", [
              seal(
                1,
                [write(ida.notebook, "x", ida.account)],
                [yield* Fixture.keyBox(ida.notebook, ida.account)],
              ),
              seal(2, [write(ida.notebook, "y", ida.account)]),
            ]),
          );

          // Lena renews her key: a box her generation 0 signed may come from a thief of that key.
          yield* (yield* Fixture.Keys).publish(yield* Fixture.recordOf(lena.account, 1));

          const renewed = (recipientGeneration: number) =>
            Fixture.keyBox(lena.notebook, lena.account, {
              authorGeneration: 1,
              recipientGeneration,
            });

          const olderAuthor = yield* push(lena.account, "signatures-c", [
            seal(1, [write(lena.notebook, "x", lena.account)], [box]),
          ]);

          const olderSealingKey = yield* opening(lena, "signatures-d", yield* renewed(0));

          const [stored] = yield* sql<{ readonly rows: number }>`
            select count(*)::int as rows from sync_row
            where space_id in (${lena.notebook}, ${ida.notebook})
          `;

          const newest = yield* opening(lena, "signatures-e", yield* renewed(1));

          // A removal made her key due for renewal: her next write waits until a device renews it.
          const keys = yield* Fixture.Keys;
          const later = [seal(2, [write(lena.notebook, "y", lena.account)])];
          yield* keys.renewing(lena.account, true);
          const due = yield* answer(push(lena.account, "signatures-e", later));
          yield* keys.renewing(lena.account, false);
          const renewedSince = yield* answer(push(lena.account, "signatures-e", later));

          const cases = [
            ["a forged signature", forgedSignature],
            ["no key record yet", noRecord],
            ["an older author generation", olderAuthor],
            ["her own older sealing key", olderSealingKey],
            ["stored", stored?.rows],
            ["the newest generation", newest],
            ["a renewal due", due],
            ["the renewal done", renewedSince],
          ];

          expect(cases).toEqual([
            ["a forged signature", { lastMutationId: 1, outcomes: ["1 Sync.BadEnvelope"] }],
            ["no key record yet", { lastMutationId: 0, outcomes: ["1 NoKeyRecord"] }],
            [
              "an older author generation",
              {
                lastMutationId: 0,
                outcomes: [Protocol.KeysBehind.make({ mutationId: 1, generation: 1 })],
              },
            ],
            ["her own older sealing key", { lastMutationId: 0, outcomes: ["1 KeysBehind"] }],
            ["stored", 0],
            ["the newest generation", { lastMutationId: 1, outcomes: ["1 Applied"] }],
            ["a renewal due", { lastMutationId: 1, outcomes: ["2 Retry"] }],
            ["the renewal done", { lastMutationId: 2, outcomes: ["2 Applied"] }],
          ]);
        }),
    );

    it.effect(
      "a batch writes one row twice through AfterMutation, and a delete leaves a tombstone",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("batch");
          yield* openNotebook(lena, "batch-c1");
          const second = Command.AfterMutation.make({ mutationId: 2 });

          const outcomes = yield* answer(
            push(lena.account, "batch-c1", [
              seal(2, [write(lena.notebook, "row", lena.account)]),
              seal(3, [write(lena.notebook, "row", lena.account, { base: second })]),
              // Command 3 wrote the row last, so a write based on command 2 is stale.
              seal(4, [write(lena.notebook, "row", lena.account, { base: second, ct: null })]),
            ]),
          );

          expect(outcomes).toEqual({
            lastMutationId: 3,
            outcomes: ["2 Applied", "3 Applied", "4 Stale"],
          });
          const version = Command.AtVersion.make({ version: 3 });

          expect(
            yield* answer(
              push(lena.account, "batch-c1", [
                seal(4, [write(lena.notebook, "row", lena.account, { base: version, ct: null })]),
              ]),
            ),
          ).toEqual({ lastMutationId: 4, outcomes: ["4 Applied"] });

          // A device that holds version 3 gets the delete. A new device gets live rows only.
          const { patches } = yield* pull(lena.account, "batch-c1", 4, [
            { space: lena.notebook, version: 3 },
          ]);

          expect(patches.find((patch) => patch.space === lena.notebook)?.ops).toEqual([
            { tbl: "", id: "row", version: 4, row: Protocol.Deleted.make({}) },
          ]);
        }),
    );

    it.effect("a push and a pull with another restore epoch or an old contract fail whole", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("gates");
        const { lena } = world;
        yield* push(lena.account, "gates-c1", [enroll(1, world, {})]);
        const syncEpoch = yield* SyncEpoch.current;
        const service = yield* Push.Service;
        const strict = yield* Push.make({ protocol: 1, schema: 2 });
        const request = { clientId: "gates-c1", contract, commands: [enroll(2, world, {})] };

        expect(
          yield* Effect.flip(service.push(lena.account, { ...request, syncEpoch: "restored" })),
        ).toEqual(Protocol.EpochChanged.make({ syncEpoch, lastMutationId: 1 }));

        expect(yield* Effect.flip(strict.push(lena.account, { ...request, syncEpoch }))).toEqual(
          Protocol.UpdateRequired.make({ minimum: { protocol: 1, schema: 2 } }),
        );
      }),
    );

    it.effect(
      "concurrent pushes into one space commit in version order, and a puller skips nothing and never sees the last mutation id lead its rows",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("busy");
          yield* openNotebook(lena, "busy-open");
          const pulls = yield* Pull.Service;
          const sql = yield* SqlClient.SqlClient;
          const clients = ["busy-a", "busy-b", "busy-c", "busy-d"];
          const commands = 12;

          const writers = Effect.forEach(
            clients,
            (client) =>
              Effect.forEach(
                Array.from({ length: commands }, (_, index) => index + 1),
                (mutationId) =>
                  push(lena.account, client, [
                    seal(mutationId, [
                      write(lena.notebook, `${client}-${mutationId}`, lena.account),
                    ]),
                  ]),
                { concurrency: 1, discard: true },
              ),
            { concurrency: "unbounded", discard: true },
          );

          const finish = yield* Deferred.make<void>();

          const done = yield* Effect.forkChild(
            Effect.andThen(writers, Deferred.succeed(finish, undefined)),
          );

          const seen = new Map<string, number>();
          let cursor: number | undefined;
          let leads = 0;
          let finished = false;

          // The puller polls on purpose: it is a device pulling while writers commit.
          while (!finished) {
            finished = yield* Deferred.isDone(finish);

            const response = yield* pulls
              .pull(lena.account, {
                clientId: "busy-a",
                syncEpoch: null,
                contract,
                cursors: cursor === undefined ? [] : [{ space: lena.notebook, version: cursor }],
                settledMutationId: 0,
                limit: 1000,
              })
              .pipe(Effect.orDie);

            for (const patch of response.patches.filter((each) => each.space === lena.notebook)) {
              for (const op of patch.ops) if (op.tbl === "") seen.set(op.id, op.version);
              cursor = patch.to;
            }

            // Every command up to the last mutation id must already have its row here.
            for (let id = 1; id <= (response.lastMutationId ?? 0); id++) {
              if (!seen.has(`busy-a-${id}`)) leads++;
            }
          }

          yield* Fiber.join(done);

          const stored = yield* sql<{ readonly id: string; readonly version: number }>`
            select id, version::float8 as version from sync_row
            where space_id = ${lena.notebook} and tbl = '' order by version
          `;

          expect(leads).toBe(0);
          expect(new Map(stored.map(({ id, version }) => [id, version]))).toEqual(seen);
          expect(stored.map(({ version }) => version)).toEqual(stored.map((_, index) => index + 1));
          expect(stored).toHaveLength(1 + clients.length * commands);
        }),
    );
  });
});
