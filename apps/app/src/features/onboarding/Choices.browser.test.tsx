import { RegistryContext } from "@effect/atom-react";
import { Course, Notebook, type CourseOffering, Subject, Term } from "@stu/core";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { Choices } from "./OnboardingScreen.tsx";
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
    examSubjects: new Map(),
    enrollment: Option.none(),
    previous: Option.none(),
  }),
});

// The draft names the course step, as after a restart in the middle of it, or one an older release kept.
it.each([
  { name: "nothing to choose", offering: required, heading: "Dieses Studienbuch gehört" },
  { name: "a subject to choose", offering: elective, heading: "Deine Fächer" },
])("a restart at a school with $name shows: $heading", async ({ offering, heading }) => {
  await using screen = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Choices
        flow={{ kind: "start" }}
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
