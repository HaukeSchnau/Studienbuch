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
  ["demo", "Subject", "ma", { name: "Mathematik", shortName: "MA" }],
  ["demo", "Course", "de-1", { name: "DE-1", subjectId: "de" }],
  ["demo", "Course", "ku-1", { name: "KU-1", subjectId: "ku" }],
  ["demo", "Course", "ma-1", { name: "MA-1", subjectId: "ma" }],
  takes(["de-1"]),
];

/**
 * Lena's device, on which she began a grade in the sheet without a course, and others in the sheets of
 * `own` courses, and the sheet at `address`.
 */
const opened = Effect.fn("Test.opened")(function* (
  accountId: string,
  begun: GradeInput.Draft,
  address: string,
  own: Readonly<Record<string, GradeInput.Draft>> = {},
  /** The device has no room for the draft under this key's end. */
  full?: string,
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

  for (const [course, held] of [[undefined, begun], ...Object.entries(own)] as const) {
    registry.mount(draftOf(course));
    yield* result(draftOf(course));
    registry.set(draftOf(course), held);
  }

  if (full !== undefined) yield* device.fill(full);

  const sheet = () => (
    <RegistryContext.Provider value={registry}>
      <GradeSheetScreen />
    </RegistryContext.Provider>
  );

  const view = yield* Effect.acquireDisposable(
    Effect.promise(() =>
      render(<Text>Noten</Text>, {
        routes: { "noten/neu": sheet, "noten/[courseId]/neu": sheet },
      }),
    ),
  );

  yield* Effect.promise(async () => {
    await expect.element(view.getByText("Noten")).toBeVisible();
    router.push(address);
  });

  // The draft without a course is emptied last, after its course has what it held.
  const handedOver = Effect.promise(() =>
    expect.poll(() => AsyncResult.value(registry.get(loose))).toEqual(Option.some({})),
  );

  // The sheet is a dialog, outside the view.
  return {
    ...device,
    draftOf,
    handedOver,
    topic: page.getByRole("textbox", { name: "Thema, wenn du magst" }),
  };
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
    const { registry, draftOf, topic } = yield* opened(
      `grade-sheet-${String(shown.length)}`,
      begun,
      address,
    );

    yield* Effect.promise(async () => {
      await expect.element(topic).toHaveValue(shown);
      // What goes to Deutsch leaves its own sheet last.
      await expect
        .poll(() => AsyncResult.value(registry.get(draftOf(undefined))))
        .toEqual(Option.some(left));
    });
  }).pipe(Effect.scoped),
);

it.effect("Deutsch's form stays while a grade begun for Kunst goes to Kunst", () =>
  Effect.gen(function* () {
    const { registry, result, pulls, draftOf, handedOver, topic } = yield* opened(
      "grade-sheet-beside",
      { kind: "Oral", note: "Collage", course: "ku-1" },
      "/noten/de-1/neu?halbjahr=2026-1",
    );

    const kunst = draftOf("ku-1");

    registry.mount(kunst);
    yield* Effect.promise(() => topic.fill("Gedich"));

    const field = topic.element();

    // Lena takes Kunst again on another device, while she types here.
    yield* pulls([takes(["de-1", "ku-1"])]);

    yield* handedOver;
    expect(yield* result(kunst)).toEqual({ kind: "Oral", note: "Collage" });
    // The same field: a form drawn anew would have lost the focus and the keyboard.
    expect(topic.element()).toBe(field);
    expect(document.activeElement).toBe(field);
    yield* Effect.promise(() => expect.element(topic).toHaveValue("Gedich"));
  }).pipe(Effect.scoped),
);

it.effect("a grade begun without a course waits until Deutsch's own is dropped", () =>
  Effect.gen(function* () {
    const address = "/noten/de-1/neu?halbjahr=2026-1";

    const { result, draftOf, handedOver, topic } = yield* opened(
      "grade-sheet-two-topics",
      { note: "Referat" },
      address,
      { "de-1": { note: "Gedicht" } },
    );

    yield* Effect.promise(async () => {
      await expect.element(topic).toHaveValue("Gedicht");
      await page.getByRole("button", { name: "Verwerfen" }).click();
      await expect.element(topic).not.toBeInTheDocument();
    });

    // The closing sheet, whose draft is empty by now, took nothing.
    expect(yield* result(draftOf("de-1"))).toEqual({});
    expect(yield* result(draftOf(undefined))).toEqual({ note: "Referat" });

    yield* Effect.promise(async () => {
      router.push(address);
      await expect.element(topic).toHaveValue("Referat");
    });

    yield* handedOver;
  }).pipe(Effect.scoped),
);

it.effect("on a full device the sheet shows what was begun, and still closes", () =>
  Effect.gen(function* () {
    const { result, draftOf, topic } = yield* opened(
      "grade-sheet-full",
      { note: "Referat" },
      "/noten/de-1/neu?halbjahr=2026-1",
      {},
      "-de-1",
    );

    yield* Effect.promise(async () => {
      await expect.element(topic).toHaveValue("Referat");
      await page.getByRole("button", { name: "Verwerfen" }).click();
      // Back on Noten, not only out of sight: a sheet that goes blank as it closes stays open.
      await expect.poll(() => router.canGoBack()).toBe(false);
    });

    expect(yield* result(draftOf(undefined))).toEqual({ note: "Referat" });
  }).pipe(Effect.scoped),
);

it.effect("a grade begun for Mathe replaces none begun in Mathe's own sheet", () =>
  Effect.gen(function* () {
    const begun = { note: "x", course: "ma-1" };

    const { result, pulls, draftOf, topic } = yield* opened(
      "grade-sheet-two-for-mathe",
      begun,
      "/noten/de-1/neu?halbjahr=2026-1",
      { "ma-1": { value: 3, scale: "Points", note: "M" } },
    );

    // From Deutsch's sheet it would go to Mathe unseen.
    yield* Effect.promise(() => expect.element(topic).toHaveValue(""));
    yield* pulls([takes(["de-1", "ma-1"])]);

    yield* Effect.promise(async () => {
      router.replace("/noten/ma-1/neu?halbjahr=2026-1");
      await expect.element(topic).toHaveValue("M");
    });

    expect(yield* result(draftOf("ma-1"))).toEqual({ value: 3, scale: "Points", note: "M" });
    expect(yield* result(draftOf(undefined))).toEqual(begun);
  }).pipe(Effect.scoped),
);

/** Types into the field at once, where a browser's own typing would come after a local save. */
const typeNow = (field: Element, text: string) => {
  // React hears of a change only past its own setter on the element.
  Reflect.set(HTMLTextAreaElement.prototype, "value", text, field);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

it.effect("a topic typed on after the press stays with its course, not with the next sheet", () =>
  Effect.gen(function* () {
    const { registry, result, pulls, waitingAfter, draftOf, handedOver, topic } = yield* opened(
      "grade-sheet-typed-on",
      { kind: "Written", value: 12, scale: "Points", note: "Ableitungen" },
      "/noten/neu?halbjahr=2026-1",
      { "de-1": { note: "Gedicht" } },
    );

    const mathe = draftOf("ma-1");

    registry.mount(mathe);
    yield* pulls([takes(["de-1", "ma-1"])]);

    yield* Effect.promise(async () => {
      await page.getByRole("radio", { name: "Mathematik" }).click();
      await expect.element(topic).toHaveValue("Ableitungen");

      const press = page.getByRole("button", { name: "Eintragen", exact: true }).element();
      const field = topic.element();

      if (press instanceof HTMLElement) press.click();
      typeNow(field, "Ableitungen II");
      await expect.element(topic).not.toBeInTheDocument();
    });

    expect(yield* waitingAfter(1)).toEqual(["grade.enter"]);

    yield* Effect.promise(async () => {
      router.push("/noten/de-1/neu?halbjahr=2026-1");
      await expect.element(topic).toHaveValue("Gedicht");
    });

    yield* handedOver;
    expect(yield* result(draftOf("de-1"))).toEqual({ note: "Gedicht" });
    expect(yield* result(mathe)).toEqual({
      note: "Ableitungen II",
      base: { note: "Ableitungen" },
    });
  }).pipe(Effect.scoped),
);
