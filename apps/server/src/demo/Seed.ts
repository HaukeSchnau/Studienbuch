/**
 * The demo school, and its personas with their key records, their courses this term and in the
 * terms before it since last school year, and encrypted content. `prepare` runs it when `STUDIENBUCH_DEMO_SCHOOL=seed`, and
 * `console demo seed` on request. A second run that week writes only a new Stand, and removes the
 * past lessons that expired in between.
 */
import { Demo } from "@stu/api/Demo";
import { Enrollment } from "@stu/core";
import { Dev } from "@stu/api/Dev";
import { CryptoSuite } from "@stu/e2ee";
import { System } from "@stu/api/System";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { KeyStore } from "../keys/KeyStore.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Access } from "../school/Access.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { Schools } from "../school/Schools.ts";
import { DemoAccounts } from "./DemoAccounts.ts";
import { DemoKeys } from "./DemoKeys.ts";
import { DemoNotebooks } from "./DemoNotebooks.ts";
import { DemoSchool } from "./DemoSchool.ts";

export * as Seed from "./Seed.ts";

/**
 * Seeds the demo school and its personas, or brings them to today's school year and term. It needs
 * `DemoAccounts.Seeding`, which only `prepare` and the console provide.
 */
export const run = Effect.gen(function* () {
  const password = yield* DemoAccounts.password;
  // The personas' root keys derive from it, so a seed without it would leave them locked out.
  yield* DemoKeys.seed;

  return yield* Effect.gen(function* () {
    const today = yield* DemoSchool.today;
    const { data, term, past } = yield* DemoSchool.data(today);
    yield* Schools.publish(data, Schools.removeMissing(today));

    // Anyone may sign up to the demo school where anyone may sign in as its students. A
    // development or preview database lives for one branch, so a thousand outlast its testers.
    if (System.isDevelopmentOrPreview((yield* Deployment.Current).environment)) {
      yield* AccessCodes.ensure(
        { school: DemoSchool.id, kind: "student", maxUses: 1000 },
        Dev.demoSchoolCode,
      );
    }

    for (const persona of Demo.Persona.literals) {
      const { account, notebook } = DemoSchool.personas[persona];
      const choice = DemoSchool.choice(DemoSchool.personas[persona], term);

      const pastChoices = past.map((each) =>
        DemoSchool.pastChoice(DemoSchool.personas[persona], each),
      );

      yield* DemoAccounts.ensure(persona, password);
      // Publishing the same record again stores nothing, so a second seed writes no key.
      yield* KeyStore.publishFirst(account, (yield* DemoKeys.chain(account)).record, Option.none());
      yield* Access.admit(account, DemoSchool.id, Option.some(choice), notebook);

      // A term that began since the last seed gets the persona's courses again.
      yield* Access.enroll(notebook, choice);

      // The past terms' choices, so Noten has Halbjahre to switch between. Their terms ended,
      // which a device's `enrollment.set` refuses.
      for (const earlier of pastChoices) yield* Access.enroll(notebook, earlier, Enrollment.any);

      yield* DemoNotebooks.seal(persona, today, term, past, [...pastChoices, choice]);
    }

    return { school: DemoSchool.id, term };
  }).pipe(
    // The seed's own rows, which `enrollment.set` accepts.
    Effect.orDie,
    Effect.provide(DemoNotebooks.layer.pipe(Layer.provideMerge(CryptoSuite.layer))),
  );
}).pipe(Effect.withSpan("Seed.run"));

/** What `prepare` runs: the seed when `STUDIENBUCH_DEMO_SCHOOL=seed`, and nothing otherwise. */
export const whenEnabled = Effect.gen(function* () {
  const enabled = yield* Config.option(Config.Literal("seed", "STUDIENBUCH_DEMO_SCHOOL"));

  if (Option.isNone(enabled)) return;

  const seeded = yield* run;
  yield* Effect.logInfo("Seeded the demo school").pipe(
    Effect.annotateLogs({ school: seeded.school, term: seeded.term }),
  );
});

export const command = Command.make("demo").pipe(
  Command.withDescription("The demo school"),
  Command.withSubcommands([
    Command.make("seed", {}, () =>
      Effect.flatMap(run, (seeded) =>
        Console.log(`Seeded ${seeded.school} with Lena, Tom and Mia for ${seeded.term}`),
      ),
    ).pipe(Command.withDescription("Seeds the demo school, or brings it to today's term")),
  ]),
);
