import { RegistryContext, useAtom } from "@effect/atom-react";
import { Course, Subject, Teacher, Term } from "@stu/core";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { Onboarding } from "./Onboarding.ts";
import { SubjectChoice } from "./SubjectChoice.ts";
import { Progress, SubjectStickers } from "./SubjectStickers.tsx";

const term = Term.Id.make("winter");

interface Offered {
  readonly id: string;
  readonly name: string;
  readonly teacher: string;
  /** The required elective group it belongs to. */
  readonly group?: string;
}

const offering = (courses: ReadonlyArray<Offered>) =>
  SubjectChoice.of(
    Onboarding.electiveGroups(
      {
        id: term,
        name: "1. Halbjahr",
        classes: [],
        offerings: courses.map(({ id, teacher, group }) => ({
          courseId: Course.Id.make(id),
          termId: term,
          gradeLevels: [12],
          classIds: [],
          groupKey: group ?? id,
          choiceRequired: group !== undefined,
          teacherIds: [Teacher.Id.make(teacher)],
        })),
        courses: new Map(
          courses.map(({ id }) => [id, { name: id, subjectId: Subject.Id.make(id) }]),
        ),
        subjects: new Map(courses.map(({ id, name }) => [id, { name, shortName: id }])),
        teachers: new Map(courses.map(({ teacher }) => [teacher, { shortName: teacher }])),
        settings: {},
        published: true,
        examSubjects: new Map(),
        enrollment: Option.none(),
        previous: Option.none(),
      },
      { termId: term, gradeLevel: 12 },
    ),
  );

const maths: ReadonlyArray<Offered> = [
  { id: "MA1", name: "Mathematik", teacher: "Brandt" },
  { id: "MA2", name: "Mathematik", teacher: "Voss" },
  { id: "MA23", name: "Mathematik", teacher: "Kaya" },
];

const computing = { id: "if1", name: "Informatik", teacher: "Voss" };
const physics = { id: "PH1", name: "Physik", teacher: "Kaya" };

/** What the school offers, and the step's choice, as the draft keeps it. */
const step = (courses: ReadonlyArray<Offered> = [...maths, computing]) =>
  Atom.make<{
    readonly courses: ReadonlyArray<Offered>;
    readonly chosen: ReadonlySet<Course.Id>;
  }>({ courses, chosen: new Set<Course.Id>() });

function Step({ atom }: { readonly atom: ReturnType<typeof step> }) {
  const [{ courses, chosen }, save] = useAtom(atom);
  const choices = offering(courses);

  return (
    <Progress {...SubjectChoice.progress(choices, chosen, { before: [], rest: false })}>
      <SubjectStickers
        choices={choices}
        chosen={chosen}
        missing={new Set()}
        onChange={(next) => save({ courses, chosen: next })}
        onPaper
      />
    </Progress>
  );
}

const show = async (atom = step()) => {
  const registry = AtomRegistry.make();

  const view = await render(
    <RegistryContext.Provider value={registry}>
      <Step atom={atom} />
    </RegistryContext.Provider>,
  );

  // It is on screen a moment after it renders, and a key pressed before that goes astray.
  await expect.element(view.getByText(/^Noch /u)).toBeVisible();

  return { registry, atom, view };
};

/** The school offers another subject, whose sticker comes first and moves the others along. */
const offerBiology = ({ registry, atom }: Awaited<ReturnType<typeof show>>) =>
  registry.update(atom, (now) => ({
    ...now,
    courses: [{ id: "BI1", name: "Biologie", teacher: "Winter" }, ...now.courses],
  }));

it("the keyboard chooses a subject's course and comes back to the subject", async () => {
  const shown = await show();
  await using view = shown.view;

  const button = (name: string) => view.getByRole("button", { name, exact: true });
  const radio = (name: string) => view.getByRole("radio", { name });

  // One course on offer: a press takes it, and another leaves it.
  await userEvent.tab();
  await expect.element(button("Informatik, if1 bei Voss")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(view.getByText("1 Fach")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(view.getByText("Noch kein Fach")).toBeVisible();

  // Several: the choice opens with the focus in it, and the arrow keys go round.
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.element(radio("MA1 bei Brandt")).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(radio("MA23 bei Kaya")).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}{Enter}");

  const taken = button("Mathematik, MA2 bei Voss, 3 Kurse zur Wahl");

  await expect.element(taken).toHaveFocus();
  await expect.element(taken).toHaveAttribute("aria-expanded", "false");
  await expect.element(radio("MA2 bei Voss")).not.toBeInTheDocument();

  // In two courses: boxes to tick, and the choice stays open.
  await userEvent.keyboard("{Enter}");
  await button("Ich bin in zwei Kursen").click();
  await view.getByRole("checkbox", { name: "MA1 bei Brandt" }).click();
  await expect
    .element(button("Mathematik, MA1 bei Brandt und MA2 bei Voss, 3 Kurse zur Wahl"))
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(view.getByText("1 Fach")).toBeVisible();
  shown.registry.dispose();
});

it("a subject taken for good keeps the focus", async () => {
  const shown = await show(
    step([
      { id: "ku1", name: "Kunst", teacher: "Kaya", group: "kunst-musik" },
      { id: "mu1", name: "Musik", teacher: "Voss", group: "kunst-musik" },
    ]),
  );

  await using view = shown.view;
  const kunst = view.getByRole("button", { name: "Kunst, ku1 bei Kaya" });

  // The group must be answered, so Kunst can't be left again.
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.element(kunst).toHaveAttribute("aria-pressed", "true");
  await expect.element(kunst).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(kunst).toHaveAttribute("aria-pressed", "true");
  shown.registry.dispose();
});

it("a school that offers more while the step is open leaves the focus where it is", async () => {
  const shown = await show();
  await using view = shown.view;
  const informatik = view.getByRole("button", { name: "Informatik, if1 bei Voss" });
  const biologie = view.getByRole("button", { name: "Biologie, BI1 bei Winter" });

  await view.getByRole("button", { name: /^Mathematik/ }).click();
  await view.getByRole("radio", { name: "MA1 bei Brandt" }).click();
  await expect.element(view.getByRole("radio", { name: "MA1 bei Brandt" })).not.toBeInTheDocument();

  await informatik.click();
  offerBiology(shown);
  await expect.element(biologie).toBeVisible();
  await expect.element(informatik).toHaveFocus();

  shown.registry.dispose();
});

it("an open choice stays open, with the focus in it, when it moves to another row's end", async () => {
  const shown = await show(step([computing, ...maths, physics]));
  await using view = shown.view;
  const option = view.getByRole("radio", { name: "MA2 bei Voss" });

  await view.getByRole("button", { name: /^Mathematik/ }).click();
  await expect.element(view.getByRole("radio", { name: "MA1 bei Brandt" })).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(option).toHaveFocus();

  // Physik ends the row at first, and Mathematik once Biologie comes before them.
  offerBiology(shown);
  await expect
    .element(view.getByRole("button", { name: "Biologie, BI1 bei Winter" }))
    .toBeVisible();
  await expect.element(option).toHaveFocus();
  shown.registry.dispose();
});
