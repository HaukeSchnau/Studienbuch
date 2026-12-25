import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkPanel } from "@stu/domain-ui/homework/HomeworkPanel";
import { Button } from "@stu/ui/Button";
import { keepFocusFor } from "@stu/ui/useKeptFocus";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Locator, userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";

// The accessibility statement (/barrierefreiheit) says the keyboard focus is always visible, and on
// the Übersicht a homework ticked by keyboard leaves with it.

const day = Schema.decodeUnknownSync(CivilTime.PlainDate);
const today = day("2026-12-25");

const homework = (id: string, dueOn: string): HomeworkItem.Source => ({
  id,
  dueOn: day(dueOn),
  title: id,
  course: "Deutsch",
  subject: Option.none(),
  waiting: false,
});

const list = Atom.make<ReadonlyArray<HomeworkItem.Source>>([
  homework("lesen", "2026-12-28"),
  homework("schreiben", "2026-12-29"),
]);

/** The homework whose page lies over the Übersicht, which closes once it is ticked there. */
const page = Atom.make<string | undefined>(undefined);

function Overview() {
  const [opened, setOpened] = useAtom(page);
  const [homework, setHomework] = useAtom(list);
  const undoes = homework.find(({ id }) => id === "lesen")?.doneOn !== undefined;

  const toggle = (id: string, done: boolean) =>
    setHomework((all) =>
      all.map((each) => (each.id === id ? { ...each, doneOn: done ? today : undefined } : each)),
    );

  return (
    <>
      <HomeworkPanel
        homework={homework}
        today={today}
        evening={false}
        onToggle={toggle}
        onFeel={() => undefined}
        seen={{ visible: opened === undefined, reader: false }}
        onOpen={setOpened}
        onAll={() => undefined}
      />
      {opened === undefined ? null : (
        <Button
          label="Fertig?"
          onPress={() => {
            keepFocusFor(opened);
            toggle(opened, true);
            setOpened(undefined);
          }}
        />
      )}
      {/* It goes with its press, as HomeworkUndo's does. */}
      {undoes ? (
        <Button
          label="Rückgängig"
          onPress={() => {
            keepFocusFor("lesen");
            toggle("lesen", false);
          }}
        />
      ) : null}
    </>
  );
}

const renderOverview = () =>
  render(
    <RegistryProvider>
      <Overview />
    </RegistryProvider>,
  );

const focused = () => document.activeElement?.getAttribute("aria-label");

/** Whether the browser draws its ring on what has the focus. */
const ringed = () => document.activeElement?.matches(":focus-visible");

/** As Tab reaches it. Pressed once for real, so the browser knows the student is at the keyboard. */
const tabTo = async (control: Locator) => {
  await userEvent.tab();
  control.element().focus();
};

it("a homework ticked by keyboard hands its focus on, after the last one to the heading", async () => {
  await using view = await renderOverview();

  await expect.element(view.getByRole("checkbox", { name: "Deutsch: lesen" })).toBeVisible();
  await tabTo(view.getByRole("checkbox", { name: "Deutsch: lesen" }));
  await userEvent.keyboard(" ");

  await expect.poll(focused, { timeout: 5000 }).toBe("Deutsch: schreiben");
  expect(ringed()).toBe(true);
  await userEvent.keyboard(" ");

  await expect.poll(focused, { timeout: 5000 }).toBe("Hausaufgaben");
  expect(ringed()).toBe(true);
});

it("it takes no focus from a student who moved on, and gives none to a mouse", async () => {
  await using view = await renderOverview();

  const box = view.getByRole("checkbox", { name: "Deutsch: lesen" });

  await expect.element(box).toBeVisible();
  await tabTo(view.getByRole("checkbox", { name: "Deutsch: lesen" }));
  await userEvent.keyboard(" ");
  await userEvent.tab({ shift: true });

  const moved = focused();

  await expect.element(box, { timeout: 5000 }).not.toBeInTheDocument();
  expect(focused()).toBe(moved);

  const last = view.getByRole("checkbox", { name: "Deutsch: schreiben" });

  await userEvent.click(last);
  await expect.element(last, { timeout: 5000 }).not.toBeInTheDocument();
  expect(focused()).not.toBe("Hausaufgaben");
});

it("what brings a homework back hands its focus to the homework's box", async () => {
  await using view = await renderOverview();

  const box = view.getByRole("checkbox", { name: "Deutsch: lesen" });

  await expect.element(box).toBeVisible();
  await userEvent.click(box);
  await expect.element(view.getByRole("button", { name: "Rückgängig" })).toBeVisible();
  await expect.element(box, { timeout: 5000 }).not.toBeInTheDocument();

  await tabTo(view.getByRole("button", { name: "Rückgängig" }));
  await userEvent.keyboard("{Enter}");

  await expect.poll(focused, { timeout: 5000 }).toBe("Deutsch: lesen");
  expect(ringed()).toBe(true);
});

it("a homework ticked on its own page hands its focus on once that page has closed", async () => {
  await using view = await renderOverview();

  for (const [homework, next] of [
    ["lesen", "Deutsch: schreiben"],
    ["schreiben", "Hausaufgaben"],
  ] as const) {
    await userEvent.click(
      view.getByRole("button", { name: new RegExp(`^Deutsch: ${homework}, `, "u") }),
    );

    const done = view.getByRole("button", { name: "Fertig?" });

    await expect.element(done).toBeVisible();
    await tabTo(done);
    await userEvent.keyboard("{Enter}");

    await expect.poll(focused).toBe(next);
    expect(ringed()).toBe(true);
  }
});
