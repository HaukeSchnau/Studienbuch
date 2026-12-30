import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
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
  [
    notebook,
    "Enrollment",
    "2026-1",
    { termId: "2026-1", gradeLevel: 11, classId: null, courseIds: ["de-1"] },
  ],
];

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
    const accountId = `grade-sheet-${String(shown.length)}`;

    const { registry, result, arrived } = yield* AccountEngineTesting.offline(accountId, pulled);

    // The device holds the notebook's key, and all of its rows have come.
    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
          secrets.set("root-key", new Uint8Array(32).fill(7)),
        ),
      ),
    );

    yield* arrived;

    const loose = GradesState.draft({
      accountId,
      key: GradeInput.draftKey(undefined, undefined, "2026-1"),
    });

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

      // The sheet is a dialog, outside the view.
      const topic = page.getByRole("textbox", { name: "Thema, wenn du magst" });

      await expect.element(topic).toHaveValue(shown);
    });

    expect(yield* result(loose)).toEqual(left);
  }).pipe(Effect.scoped),
);
