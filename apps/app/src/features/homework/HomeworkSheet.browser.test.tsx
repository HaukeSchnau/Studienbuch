import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import { HomeworkForm } from "@stu/domain-ui/homework/HomeworkForm";
import { useHomeworkForm } from "@stu/domain-ui/homework/useHomeworkForm";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import { render } from "../../infra/testing/render.tsx";
import type { HomeworkInput } from "./HomeworkInput.ts";
import { useEntered } from "./useEntered.ts";

const stored = Atom.make<HomeworkInput.Draft>({ title: "Gedicht lernen" });

/** A sheet's draft, with a button for each thing that happens to it. */
function Entered() {
  const [draft, setDraft] = useAtom(stored);
  const { touched, done, send } = useEntered(draft);

  return (
    <>
      <Text>{`${touched.title ?? "leer"}, ${done ? "fertig" : "offen"}`}</Text>
      <Button label="Speichern" onPress={() => send(touched)} />
      <Button label="Abgelehnt" onPress={() => send(undefined)} />
      <Button label="Entwurf weg" onPress={() => setDraft({})} />
    </>
  );
}

it.each([
  {
    how: "a saved one stays on screen and takes nothing more",
    answer: [],
    shows: "Gedicht lernen, fertig",
  },
  { how: "a refused one is a draft like before", answer: ["Abgelehnt"], shows: "leer, offen" },
])("of what a sheet sent, $how", async ({ answer, shows }) => {
  await using view = await render(
    <RegistryProvider>
      <Entered />
    </RegistryProvider>,
  );

  await view.getByRole("button", { name: "Speichern" }).click();
  await expect.element(view.getByText("Gedicht lernen, offen")).toBeVisible();

  for (const name of [...answer, "Entwurf weg"]) await view.getByRole("button", { name }).click();

  await expect.element(view.getByText(shows)).toBeVisible();
});

const day = Schema.decodeUnknownSync(CivilTime.PlainDate);
const nothing = () => undefined;

/** An edit whose description the student emptied before another device wrote a new one. */
function Emptied() {
  const values = { courseId: null, title: "Referat", description: "", dueOn: null };
  const { form } = useHomeworkForm({ values, onSave: nothing, onFeel: nothing });

  return (
    <HomeworkForm
      heading="Bearbeiten"
      leave={undefined}
      values={values}
      onChange={nothing}
      choices={[]}
      days={{ range: { start: day("2026-12-24"), end: day("2027-01-31") } }}
      today={day("2026-12-24")}
      newer={{ description: "Mit Quellen" }}
      form={form}
      onFeel={nothing}
    />
  );
}

it("a newer description shows also where the student's is empty, before saving removes it", async () => {
  await using view = await render(<Emptied />);

  await expect.element(view.getByText("Mit Quellen")).toBeVisible();
  await expect.element(view.getByRole("textbox", { name: "Mehr dazu" })).toBeVisible();
});
