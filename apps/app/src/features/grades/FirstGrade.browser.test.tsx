import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { CivilTime, Standing } from "@stu/core";
import { FirstGrades } from "@stu/domain-ui/grade/FirstGrades";
import { type CourseLine, CourseRows } from "@stu/domain-ui/grade/GradeOverview";
import { useStickerPlaces } from "@stu/domain-ui/grade/useStickerPlaces";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { Button } from "@stu/ui/Button";
import { View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";

// The accessibility statement (/barrierefreiheit) says the keyboard focus is always visible, and the
// button that opened the sheet goes with the first grade.

const day = Schema.decodeSync(CivilTime.PlainDate);

const line = (id: string, name: string, grades: number): CourseLine => ({
  id,
  ...SubjectMark.named(id, Option.some({ name, shortName: id })),
  grades,
  exams: [],
  examSubject: undefined,
  standing: Standing.Result.None(),
  parts: { written: Option.none(), oral: Option.none() },
});

/** The width of the list once Mathe has its first grade, and of the whole page before. */
const list = Atom.make<number | undefined>(undefined);
const whole = 1000;

function Page({ narrow }: { readonly narrow: number }) {
  const [saved, save] = useAtom(list);
  const width = saved ?? whole;
  const places = useStickerPlaces({ termId: "2026-1", width, lands: saved !== undefined });
  const courses = [line("de", "Deutsch", 0), line("ma", "Mathe", saved === undefined ? 0 : 1)];

  const given = {
    courses,
    today: day("2026-12-28"),
    year: { start: day("2026-08-01"), end: day("2027-07-31") },
  };

  return (
    <View style={{ width }} testID={places.had("ma") ? "remembers" : "forgets"}>
      {saved === undefined ? (
        <>
          <FirstGrades
            {...given}
            first
            onEnter={places.remember}
            onCourse={places.remember}
            hold={places.hold}
          />
          {/* It goes with its press, as the sheet does. */}
          <Button label="Eintragen" onPress={() => save(narrow)} />
        </>
      ) : (
        <CourseRows
          {...given}
          scale={Option.some("Points")}
          onOpen={() => undefined}
          landing={{ of: places.of, had: places.had, visible: true }}
        />
      )}
    </View>
  );
}

it.each([
  ["on a page of its own", whole],
  ["where the course comes beside the list", 500],
])("the first grade's row takes the focus once, %s", async (_, narrow) => {
  await using view = await render(
    <RegistryProvider>
      <Page narrow={narrow} />
    </RegistryProvider>,
  );

  await userEvent.click(view.getByRole("button", { name: "Erste Note eintragen" }));
  await expect.element(view.getByTestId("remembers")).toBeVisible();
  await userEvent.click(view.getByRole("button", { name: "Eintragen", exact: true }));

  await expect
    .poll(() => document.activeElement?.getAttribute("aria-label"), { timeout: 5000 })
    .toBe("Mathe, noch kein Stand");
  // A later visit to the page finds nothing left to land.
  await expect.element(view.getByTestId("forgets"), { timeout: 5000 }).toBeVisible();
});
