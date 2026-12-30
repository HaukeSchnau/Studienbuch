import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { router } from "expo-router";
import { Text } from "react-native";
import { page } from "vite-plus/test/browser";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { GradeInput } from "./GradeInput.ts";
import { GradeSheetScreen } from "./GradeSheetScreen.tsx";
import { GradesState } from "./GradesState.ts";

const notebook = "nb-lena";

const takes = (courseIds: ReadonlyArray<string>): AccountEngineTesting.Pulled => [
  notebook,
  "Enrollment",
  "2026-1",
  { termId: "2026-1", gradeLevel: 11, classId: null, courseIds },
];

/** Lena takes Deutsch and no longer Kunst, in a Halbjahr that holds every day the test may run on. */
const pulled: ReadonlyArray<AccountEngineTesting.Pulled> = [
  ["demo", "School", "demo", { name: "Demo", timeZone: "Europe/Berlin", state: "DE-NI" }],
  [
    "demo",
    "Term",
    "2026-1",
    {
      schoolYearId: "2026",
      name: "1. Halbjahr",
      dates: { start: "2020-08-01", end: "2099-07-31" },
    },
  ],
  ["demo", "Subject", "de", { name: "Deutsch", shortName: "DE" }],
  ["demo", "Subject", "ku", { name: "Kunst", shortName: "KU" }],
  ["demo", "Course", "de-1", { name: "DE-1", subjectId: "de" }],
  ["demo", "Course", "ku-1", { name: "KU-1", subjectId: "ku" }],
  takes(["de-1"]),
];

/** Lena's device, on which she began a grade in the sheet without a course, and the sheet at `address`. */
const opened = Effect.fn("Test.opened")(function* (
  accountId: string,
  begun: GradeInput.Draft,
  address: string,
) {
  const device = yield* AccountEngineTesting.offline(accountId, pulled);
  const { registry, result } = device;

  // The device holds the notebook's key, and all of its rows have come.
  yield* result(
    Atom.runtime(AccountEngine.app(accountId)).atom(
      Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
        secrets.set("root-key", new Uint8Array(32).fill(7)),
      ),
    ),
  );

  yield* device.arrived;

  const draftOf = (course: string | undefined) =>
    GradesState.draft({ accountId, key: GradeInput.draftKey(undefined, course, "2026-1") });

  const loose = draftOf(undefined);

  registry.mount(loose);
  yield* result(loose);
  registry.set(loose, begun);

  const view = yield* Effect.acquireDisposable(
    Effect.promise(() =>
      render(<Text>Noten</Text>, {
        routes: {
          "noten/[courseId]/neu": () => (
            <RegistryContext.Provider value={registry}>
              <GradeSheetScreen />
            </RegistryContext.Provider>
          ),
        },
      }),
    ),
  );

  yield* Effect.promise(async () => {
    await expect.element(view.getByText("Noten")).toBeVisible();
    router.push(address);
  });

  // The sheet is a dialog, outside the view.
  return { ...device, draftOf, topic: page.getByRole("textbox", { name: "Thema, wenn du magst" }) };
});

it.effect.each([
  {
    name: "without a course goes there, also from an address without a Halbjahr",
    address: "/noten/de-1/neu",
    begun: { kind: "Oral", note: "Referat" },
    shown: "Referat",
    left: {},
  },
  {
    name: "for a course she no longer takes waits, and Deutsch opens empty",
    address: "/noten/de-1/neu?halbjahr=2026-1",
    begun: { kind: "Oral", note: "Collage", course: "ku-1" },
    shown: "",
    left: { kind: "Oral", note: "Collage", course: "ku-1" },
  },
] as const)("a grade begun $name", ({ address, begun, shown, left }) =>
  Effect.gen(function* () {
    const { result, draftOf, topic } = yield* opened(
      `grade-sheet-${String(shown.length)}`,
      begun,
      address,
    );

    yield* Effect.promise(() => expect.element(topic).toHaveValue(shown));
    expect(yield* result(draftOf(undefined))).toEqual(left);
  }).pipe(Effect.scoped),
);

it.effect("Deutsch's form stays while a grade begun for Kunst goes to Kunst", () =>
  Effect.gen(function* () {
    const { registry, result, pulls, draftOf, topic } = yield* opened(
      "grade-sheet-beside",
      { kind: "Oral", note: "Collage", course: "ku-1" },
      "/noten/de-1/neu?halbjahr=2026-1",
    );

    const kunst = draftOf("ku-1");

    registry.mount(kunst);
    yield* Effect.promise(() => topic.fill("Gedich"));

    const field = topic.element();

    // Lena takes Kunst again on another device, while she types here.
    yield* pulls([takes(["de-1", "ku-1"])], 2);

    // Handed over once the draft without a course is empty, which is the last step.
    yield* Effect.promise(() =>
      expect
        .poll(() => AsyncResult.value(registry.get(draftOf(undefined))))
        .toEqual(Option.some({})),
    );
    expect(yield* result(kunst)).toEqual({ kind: "Oral", note: "Collage" });
    // The same field: a form drawn anew would have lost the focus and the keyboard.
    expect(topic.element()).toBe(field);
    expect(document.activeElement).toBe(field);
    yield* Effect.promise(() => expect.element(topic).toHaveValue("Gedich"));
  }).pipe(Effect.scoped),
);
