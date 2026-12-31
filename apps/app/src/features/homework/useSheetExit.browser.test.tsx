import { useAtom } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import { HomeworkDetail } from "@stu/domain-ui/homework/HomeworkDetail";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { Button } from "@stu/ui/Button";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { router, Stack } from "expo-router";
import { Text } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers, press } from "../../infra/testing/fake-timers.ts";
import { render } from "../../infra/testing/render.tsx";
import { type SheetExit, useSheetExit } from "./useSheetExit.ts";

const day = Schema.decodeSync(CivilTime.PlainDate);
const today = day("2026-11-18");

const source: HomeworkItem.Source = {
  id: "h-1",
  title: "Vokabeln lernen",
  course: "EN23",
  subject: Option.none(),
  dueOn: day("2026-11-20"),
  waiting: false,
};

/** What was asked of the homework's box, the last of which it shows. */
type Marks = Atom.Writable<ReadonlyArray<boolean>>;

interface Seen {
  readonly asked: Array<boolean>;
  /**
   * Once for each time it went back. The page stays, because the browser takes its own step back a
   * moment later, which would then close a page of the next test.
   */
  readonly backs: Array<"back">;
}

function Page({
  seen,
  marks,
  beside,
}: {
  readonly seen: Seen;
  readonly marks: Marks;
  readonly beside?: SheetExit["beside"];
}) {
  const [asked, setAsked] = useAtom(marks);
  const done = asked.at(-1) === true;
  const doneOn = done ? today : undefined;

  const exit = useSheetExit({
    back: () => seen.backs.push("back"),
    shown: { readable: true, done },
    reader: false,
    beside,
  });

  return (
    <>
      <Button label="Auf einem anderen Gerät öffnen" onPress={() => setAsked([])} />
      <Button label="In der Liste abhaken" onPress={() => setAsked([true])} />
      <HomeworkDetail
        detail={HomeworkItem.detail({ ...source, doneOn }, today)}
        onMark={(next) => {
          seen.asked.push(next);
          setAsked([...asked, next]);
          exit.marked(next);
        }}
        onFeel={() => undefined}
        onDelete={() => undefined}
        leaves={exit.leaves}
        onGone={exit.onGone}
      />
    </>
  );
}

/** Opens the homework's page and holds the clock. */
const openPage = async (beside?: SheetExit["beside"]) => {
  const seen: Seen = { asked: [], backs: [] };
  const marks: Marks = Atom.make<ReadonlyArray<boolean>>([]);

  const view = await render(<Page seen={seen} marks={marks} beside={beside} />, {
    routes: {
      _layout: () => <Stack screenOptions={{ headerShown: false }} />,
      woche: () => <Text>Meine Woche</Text>,
    },
  });

  const box = view.getByRole("checkbox", { name: /^(Fertig\?|Erledigt)/u });

  await expect.element(box).toBeVisible();

  const clock = fakeTimers();

  return {
    view,
    box,
    seen,
    /** Well past the moment a done homework's page closes, twice over. */
    later: () => vi.advanceTimersByTime(5000),
    [Symbol.asyncDispose]: async () => {
      clock[Symbol.dispose]();
      await view[Symbol.asyncDispose]();
    },
  };
};

it("goes back once when one finger pushes the sheet while another taps the box", async () => {
  await using page = await openPage();
  const { left, top } = page.view.getByRole("heading").element().getBoundingClientRect();
  const at = (x: number) => ({ x: left + x, y: top + 10 });

  await userEvent.pointer([
    { keys: "[MouseLeft>]", coords: at(10) },
    { coords: at(40) },
    { coords: at(80) },
    { coords: at(130) },
  ]);
  // The other finger, which the browser's one mouse can't be.
  press(page.box);
  await userEvent.pointer([{ keys: "[/MouseLeft]", coords: at(130) }]);
  await expect.element(page.box, { interval: 0 }).toBeChecked();

  page.later();
  expect(page.seen).toEqual({ asked: [true], backs: ["back"] });
});

it("stays when the box is opened again before the page closes", async () => {
  await using page = await openPage();

  press(page.box);
  await expect.element(page.box, { interval: 0 }).toBeChecked();
  press(page.box);
  await expect.element(page.box, { interval: 0 }).not.toBeChecked();

  page.later();
  expect(page.seen).toEqual({ asked: [true, false], backs: [] });
});

it("stays when another device opens the homework again meanwhile", async () => {
  await using page = await openPage();

  press(page.box);
  await expect.element(page.box, { interval: 0 }).toBeChecked();
  press(page.view.getByText("Auf einem anderen Gerät öffnen"));
  await expect.element(page.box, { interval: 0 }).not.toBeChecked();

  page.later();
  expect(page.seen.backs).toEqual([]);
});

it("doesn't go back when the student has already gone somewhere else", async () => {
  await using page = await openPage();

  press(page.box);
  await expect.element(page.box, { interval: 0 }).toBeChecked();
  router.push("/woche");
  await expect.element(page.view.getByText("Meine Woche"), { interval: 0 }).toBeVisible();

  page.later();
  expect(page.seen.backs).toEqual([]);
});

it("beside the list, a sheet whose row was ticked makes room for the next one once", async () => {
  await using page = await openPage({ flies: "right" });

  press(page.view.getByText("In der Liste abhaken"));
  await expect.element(page.box, { interval: 0 }).toBeChecked();

  page.later();
  await vi.waitFor(() => {
    page.later();
    expect(page.seen.backs).toEqual(["back"]);
  });
});

it("beside the list, the last open one stays once it is done", async () => {
  await using page = await openPage({ flies: undefined });

  press(page.box);
  await expect.element(page.box, { interval: 0 }).toBeChecked();

  page.later();
  expect(page.seen.backs).toEqual([]);
});
