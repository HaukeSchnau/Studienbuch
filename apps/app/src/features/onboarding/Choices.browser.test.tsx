import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  Course,
  type CourseOffering,
  Enrollment,
  Notebook,
  NotebookProfile,
  Subject,
  Term,
} from "@stu/core";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { userEvent } from "vite-plus/test/browser";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { Drafts } from "../../infra/runtime/Drafts.ts";
import { render } from "../../infra/testing/render.tsx";
import { Choices, type Flow, OnboardingScreen } from "./OnboardingScreen.tsx";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";

const term = Term.Id.make("winter");

const required: CourseOffering.Row = {
  courseId: Course.Id.make("ma"),
  termId: term,
  gradeLevels: [11],
  classIds: [],
};

const elective: CourseOffering.Row = { ...required, groupKey: "ma" };

const snapshot = (offering: CourseOffering.Row): Onboarding.Snapshot => ({
  id: Notebook.Id.make("nb-lena"),
  schoolName: "Demo-Gymnasium",
  profile: {},
  refused: Option.none(),
  examSubjects: new Map(),
  asked: Option.none(),
  lacking: undefined,
  ahead: Option.none(),
  refusedAhead: Option.none(),
  term: Option.some({
    id: term,
    name: "1. Halbjahr",
    classes: [],
    offerings: [offering],
    courses: new Map([["ma", { name: "MA1", subjectId: Subject.Id.make("s-ma") }]]),
    subjects: new Map([["s-ma", { name: "Mathematik", shortName: "MA" }]]),
    teachers: new Map(),
    settings: {},
    published: true,
    examSubjects: new Map(),
    enrollment: Option.none(),
    previous: Option.none(),
  }),
});

const start: Flow = { kind: "start" };

const route = { back: "/", leave: () => {}, isOpen: () => true } as const;

const edit: Flow = { ...route, kind: "edit", next: () => {} };

const ahead: Flow = { ...route, kind: "ahead" };

const mia = Schema.decodeSync(NotebookProfile.DisplayName)("Mia");

/** A student with a name and last Halbjahr's courses, in one that has none of them. */
const newHalbjahr = (offering: CourseOffering.Row): Onboarding.Snapshot => {
  const now = snapshot(offering);

  return {
    ...now,
    profile: { displayName: mia },
    term: Option.map(now.term, (each) => ({
      ...each,
      previous: Option.some({
        termId: Term.Id.make("last"),
        gradeLevel: 11,
        courseIds: [Course.Id.make("de")],
      }),
    })),
  };
};

const older = { ...OnboardingState.emptyDraft, name: "Mia", step: "courses" } as const;

const fresh = OnboardingState.emptyDraft;

// An older draft names the course step, as after a restart in the middle of it, or one an older release
// kept. At a new Halbjahr the reading names it (`Onboarding.next`).
it.each([
  {
    name: "at a school with nothing to choose, the name step",
    flow: start,
    held: snapshot(required),
    draft: older,
    heading: "Dieses Studienbuch gehört",
    asksName: true,
  },
  {
    name: "at a school with a subject to choose, the course step",
    flow: start,
    held: snapshot(elective),
    draft: older,
    heading: "Deine Fächer",
    asksName: false,
  },
  {
    name: "in Profil's edit, the course step also without a choice",
    flow: edit,
    held: snapshot(required),
    draft: older,
    heading: "Kurse",
    asksName: false,
  },
  {
    name: "in a new Halbjahr with nothing to choose, the name step",
    flow: start,
    held: newHalbjahr(required),
    draft: fresh,
    heading: "Neues Halbjahr",
    asksName: true,
  },
  {
    name: "in a new Halbjahr with a subject to choose, the course step",
    flow: start,
    held: newHalbjahr(elective),
    draft: fresh,
    heading: "Neues Halbjahr",
    asksName: false,
  },
  {
    name: "from the slip of a new Halbjahr, the course step also without a choice",
    flow: ahead,
    held: newHalbjahr(required),
    draft: fresh,
    heading: "Neues Halbjahr",
    asksName: false,
  },
])("shows $name", async ({ flow, held, draft, heading, asksName }) => {
  await using screen = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Choices
        flow={flow}
        accountId="skips-choices"
        snapshot={held}
        start="courses"
        draft={draft}
      />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByRole("heading", { name: heading })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Fertig/ })).toBeVisible();

  expect(
    screen.getByRole("textbox", { name: "Wie soll die App dich nennen?" }).query() !== null,
  ).toBe(asksName);
});

/** Profil's edit, `leave` counting how often it was left. */
function Edit({ leave }: { readonly leave: () => void }) {
  const draft = useAtomValue(OnboardingState.editDraft("drops-edit"));

  return AsyncResult.isSuccess(draft) ? (
    <Choices
      flow={{ ...route, kind: "edit", next: () => {}, leave }}
      accountId="drops-edit"
      snapshot={{ ...snapshot(required), profile: { displayName: mia } }}
      start="who"
      draft={OnboardingState.draftFor(draft.value, snapshot(required))}
    />
  ) : null;
}

it.effect("what was changed in Profil's edit stays there, and Verwerfen drops it", () =>
  Effect.gen(function* () {
    const { registry, result } = yield* AccountEngineTesting.offline("drops-edit", []);
    const draft = OnboardingState.editDraft("drops-edit");
    registry.mount(draft);
    yield* result(draft);
    let left = 0;

    const open = () =>
      render(
        <RegistryContext.Provider value={registry}>
          <Edit leave={() => (left += 1)} />
        </RegistryContext.Provider>,
      );

    yield* Effect.promise(async () => {
      const name = { name: "Wie soll die App dich nennen?" };

      {
        await using screen = await open();
        await expect.element(screen.getByRole("textbox", name)).toHaveValue("Mia");
        expect(screen.getByRole("button", { name: "Verwerfen" }).query()).toBeNull();
        const before = AsyncResult.getOrThrow(registry.get(draft));
        // The answer that stands already is none, or signing out would ask about it.
        await screen.getByRole("radio", { name: "Nein" }).click();
        expect(registry.get(draft)).toMatchObject({ value: before });
        await screen.getByRole("textbox", name).fill("Ida");
        await expect.element(screen.getByRole("button", { name: "Verwerfen" })).toBeVisible();
      }

      await using screen = await open();
      await expect.element(screen.getByRole("textbox", name)).toHaveValue("Ida");
      await screen.getByRole("button", { name: "Verwerfen" }).click();
      await expect.element(screen.getByRole("textbox", name)).toHaveValue("Mia");
      expect(left).toBe(1);
    });
  }).pipe(Effect.scoped),
);

it.effect("Verwerfen can't pretend to drop what Fertig is saving", () =>
  Effect.gen(function* () {
    const { registry, result, waiting } = yield* AccountEngineTesting.offline("drops-edit", []);
    const draft = OnboardingState.editDraft("drops-edit");
    registry.mount(draft);
    yield* result(draft);
    registry.set(draft, { ...OnboardingState.emptyDraft, name: "Ida" });
    let left = 0;

    yield* Effect.promise(async () => {
      await using screen = await render(
        <RegistryContext.Provider value={registry}>
          <Choices
            flow={{ ...route, kind: "edit", next: () => {}, leave: () => (left += 1) }}
            accountId="drops-edit"
            snapshot={{ ...snapshot(required), profile: { displayName: mia }, term: Option.none() }}
            start="who"
            draft={{ ...OnboardingState.emptyDraft, name: "Ida" }}
          />
        </RegistryContext.Provider>,
      );

      const save = screen.getByRole("button", { name: "Fertig" });
      const drop = screen.getByRole("button", { name: "Verwerfen" });
      await expect.element(drop).toBeVisible();

      // In one moment, before the save can end.
      const [first, second] = [save.element(), drop.element()];

      if (first instanceof HTMLElement && second instanceof HTMLElement) {
        first.click();
        second.click();
      }

      expect(left).toBe(0);
      await expect.poll(() => left).toBe(1);
    });

    expect(yield* waiting).toEqual([NotebookProfile.update.name]);
  }).pipe(Effect.scoped),
);

it.effect("Verwerfen can't pretend to drop a Halbjahr's removal either", () =>
  Effect.gen(function* () {
    const account = "drops-removal";
    const { registry } = yield* AccountEngineTesting.offline(account, []);
    const removal = OnboardingState.removePast(account);
    registry.mount(removal);
    let left = 0;

    yield* Effect.promise(async () => {
      await using screen = await render(
        <RegistryContext.Provider value={registry}>
          <Choices
            flow={{
              ...route,
              kind: "past",
              termId: "winter",
              name: "1. Halbjahr",
              removable: true,
              leave: () => (left += 1),
            }}
            accountId={account}
            snapshot={newHalbjahr(elective)}
            start="courses"
            draft={{ ...OnboardingState.emptyDraft, gradeLevel: 12 }}
          />
        </RegistryContext.Provider>,
      );

      const drop = screen.getByRole("button", { name: "Verwerfen" });
      await expect.element(drop).toBeVisible();

      // In one moment, before the removal can end.
      registry.set(removal, {
        notebook: Notebook.Id.make("nb-lena"),
        termId: term,
        open: () => true,
      });
      const button = drop.element();

      if (button instanceof HTMLElement) button.click();

      expect(left).toBe(0);
    });
  }).pipe(Effect.scoped),
);

// It names what signing out would lose (`Drafts.query`).
it.effect("signing out knows of course answers that wait", () =>
  Effect.gen(function* () {
    const account = "waits-for-courses";
    const { registry, result } = yield* AccountEngineTesting.offline(account, []);

    for (const draft of [
      OnboardingState.editDraft(account),
      OnboardingState.aheadDraft(account),
      OnboardingState.pastDraft({ accountId: account, termId: "winter" }),
    ]) {
      registry.mount(draft);
      yield* result(draft);
      yield* result(
        Atom.runtime(AccountEngine.app(account)).atom(
          draft.put(registry, older).pipe(Effect.provide(KeyValueStore.layerSql())),
        ),
      );
    }

    const held = Atom.runtime(AccountEngine.app(account)).atom(Drafts.query.run());
    expect(yield* result(held)).toHaveLength(3);
  }).pipe(Effect.scoped),
);

/** The first start on what the device holds, as the gate shows it. */
function FirstStart({ accountId }: { readonly accountId: string }) {
  const reading = useAtomValue(OnboardingState.reading(accountId));

  return AsyncResult.isSuccess(reading) ? (
    <OnboardingScreen accountId={accountId} reading={reading.value} />
  ) : null;
}

/** The first start on a device that holds `rows` and an older draft on the course step. */
const firstStart = Effect.fnUntraced(function* (
  accountId: string,
  rows: ReadonlyArray<AccountEngineTesting.Pulled>,
) {
  const engine = yield* AccountEngineTesting.offline(accountId, [
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    [
      "demo",
      "Term",
      "open",
      { schoolYearId: "y", name: "Winter", dates: { start: "2021-02-01", end: "2999-07-31" } },
    ],
    ...rows,
  ]);

  const { registry, result } = engine;
  yield* engine.arrived;
  registry.mount(OnboardingState.finish(accountId));
  registry.mount(OnboardingState.draft(accountId));
  yield* result(OnboardingState.draft(accountId));

  registry.set(OnboardingState.draft(accountId), {
    ...OnboardingState.emptyDraft,
    name: "Mia",
    step: "courses",
    gradeLevel: 11,
    card: "made",
  });

  const screen = yield* Effect.acquireDisposable(
    Effect.promise(() =>
      render(
        <RegistryContext.Provider value={registry}>
          <FirstStart accountId={accountId} />
        </RegistryContext.Provider>,
      ),
    ),
  );

  return { ...engine, screen };
});

const offers = (
  id: string,
  gradeLevel: number,
  group: { readonly groupKey?: string } = {},
): AccountEngineTesting.Pulled => [
  "demo",
  "CourseOffering",
  `${id}@open`,
  { courseId: id, termId: "open", gradeLevels: [gradeLevel], classIds: [], ...group },
];

it.effect("the dial turns on to a Jahrgang with a choice, and only Weiter leads there", () =>
  Effect.gen(function* () {
    const { screen } = yield* firstStart("skips-dial", [
      offers("ma", 11),
      offers("ku", 12, { groupKey: "ku" }),
    ]);

    yield* Effect.promise(async () => {
      const dial = screen.getByRole("slider", { name: "Jahrgang" });
      await expect.element(screen.getByRole("button", { name: "Fertig" })).toBeEnabled();

      await dial.click();
      await userEvent.keyboard("{End}");
      await expect.element(dial).toHaveAttribute("aria-valuenow", "12");
      await expect.element(screen.getByRole("button", { name: "Weiter" })).toBeEnabled();

      await screen.getByRole("button", { name: "Weiter" }).click();
      await expect.element(screen.getByRole("heading", { name: "Deine Fächer" })).toBeVisible();
    });
  }).pipe(Effect.scoped),
);

const stand: AccountEngineTesting.Pulled = [
  "demo",
  "ImportStatus",
  "demo",
  { observedAt: "2026-11-18T06:00:00.000Z", coveredUntil: "2026-11-20" },
];

it.effect.each([
  {
    name: "with a timetable",
    account: "skips-published",
    rows: [stand],
    lead: "Tipp an, was du hast. Der Rest steht schon im Plan.",
  },
  {
    name: "without one",
    account: "skips-unpublished",
    rows: [],
    lead: "Tipp an, was du hast.",
  },
])("Deine Fächer at a school $name says: $lead", ({ account, rows, lead }) =>
  Effect.gen(function* () {
    const { screen } = yield* firstStart(account, [
      ["demo", "Subject", "s-ma", { name: "Mathematik", shortName: "MA" }],
      ["demo", "Course", "ma", { name: "MA1", subjectId: "s-ma" }],
      offers("ma", 11),
      offers("ku", 11, { groupKey: "ku" }),
      ...rows,
    ]);

    yield* Effect.promise(() =>
      expect.element(screen.getByText(lead, { exact: true })).toBeVisible(),
    );
  }).pipe(Effect.scoped),
);

it.effect.each<{
  readonly name: string;
  readonly account: string;
  readonly rows: ReadonlyArray<AccountEngineTesting.Pulled>;
  readonly saves: ReadonlyArray<string>;
}>([
  {
    name: "with the required courses of a school without a choice",
    account: "skips-saves-both",
    rows: [offers("ma", 11)],
    saves: [Enrollment.set.name, NotebookProfile.update.name],
  },
  {
    name: "without a Kurswahl for a term that offers nothing yet, which would never be asked for",
    account: "skips-saves-name",
    rows: [],
    saves: [NotebookProfile.update.name],
  },
])("Fertig on the name step saves the name $name", ({ account, rows, saves }) =>
  Effect.gen(function* () {
    const { screen, waiting, result } = yield* firstStart(account, rows);

    yield* Effect.promise(() => screen.getByRole("button", { name: "Fertig" }).click());
    yield* result(OnboardingState.finish(account));

    expect(yield* waiting).toEqual(saves);
  }).pipe(Effect.scoped),
);

// Jahrgang 11 has its class, and its courses come later than Jahrgang 10's.
it.effect("a Jahrgang without a course yet lets the student in, and asks once it has one", () =>
  Effect.gen(function* () {
    const account = "skips-later";

    const { registry, screen, result, pulls, waiting } = yield* firstStart(account, [
      offers("ma", 10),
      ["demo", "SchoolClass", "11.1", { schoolYearId: "y", name: "11.1", gradeLevel: 11 }],
    ]);

    const reading = OnboardingState.reading(account);
    const next = Effect.map(AtomRegistry.getResult(registry, reading), Onboarding.next);

    yield* Effect.promise(() => screen.getByRole("button", { name: "Fertig" }).click());
    yield* result(OnboardingState.finish(account));
    expect(yield* next).toBe("done");

    // Its Jahrgang and class, by which the server adds the required courses.
    expect(yield* waiting).toEqual([Enrollment.set.name, NotebookProfile.update.name]);

    yield* pulls([offers("ku", 11, { groupKey: "ku" })]);

    yield* AtomRegistry.toStreamResult(registry, reading).pipe(
      Stream.filter((now) => Onboarding.next(now) === "courses"),
      Stream.runHead,
    );

    yield* Effect.promise(async () => {
      await expect.element(screen.getByRole("heading", { name: "Deine Fächer" })).toBeVisible();
      await screen.getByRole("button", { name: /^ku/ }).click();
      await screen.getByRole("button", { name: /^Fertig/ }).click();
    });

    yield* result(OnboardingState.finish(account));
    expect(yield* next).toBe("done");
  }).pipe(Effect.scoped),
);
