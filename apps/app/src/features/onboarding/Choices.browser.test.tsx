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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { userEvent } from "vite-plus/test/browser";

import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { Choices, type Flow, OnboardingScreen } from "./OnboardingScreen.tsx";
import type { Onboarding } from "./Onboarding.ts";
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
  term: Option.some({
    id: term,
    name: "1. Halbjahr",
    classes: [],
    offerings: [offering],
    courses: new Map([["ma", { name: "MA1", subjectId: Subject.Id.make("ma") }]]),
    subjects: new Map([["ma", { name: "Mathematik", shortName: "MA" }]]),
    teachers: new Map(),
    settings: {},
    published: true,
    examSubjects: new Map(),
    enrollment: Option.none(),
    previous: Option.none(),
  }),
});

const start: Flow = { kind: "start" };

const edit: Flow = { kind: "edit", saved: () => {}, isOpen: () => true };

// The draft names the course step, as after a restart in the middle of it, or one an older release kept.
it.each([
  {
    name: "nothing to choose",
    flow: start,
    offering: required,
    heading: "Dieses Studienbuch gehört",
  },
  { name: "a subject to choose", flow: start, offering: elective, heading: "Deine Fächer" },
  {
    name: "nothing to choose, in Profil's edit,",
    flow: edit,
    offering: required,
    heading: "Kurse",
  },
])("a restart at a school with $name shows: $heading", async ({ flow, offering, heading }) => {
  await using screen = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Choices
        flow={flow}
        accountId="skips-choices"
        snapshot={snapshot(offering)}
        start="who"
        draft={{ ...OnboardingState.emptyDraft, name: "Mia", step: "courses" }}
      />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByRole("heading", { name: heading })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Fertig/ })).toBeVisible();
});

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
  id,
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
      ["demo", "Subject", "ma", { name: "Mathematik", shortName: "MA" }],
      ["demo", "Course", "ma", { name: "MA1", subjectId: "ma" }],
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
