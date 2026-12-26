import { RegistryProvider, useAtom, useAtomValue } from "@effect/atom-react";
import { assert, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { Button } from "@stu/ui/Button";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { useBesideList, useChosen } from "./useChosen.ts";

const day = Schema.decodeSync(CivilTime.PlainDate);
const today = day("2026-11-18");

const homework = (id: string, dueOn: string): HomeworkItem.Source => ({
  id,
  title: id,
  course: "EN23",
  subject: Option.none(),
  dueOn: day(dueOn),
  waiting: false,
});

const all = [homework("later", "2026-11-27"), homework("first", "2026-11-20")];

const folded = [466, 678] as const;
const open = [852, 883] as const;

/** The test's window, which gets its size back once the test ends. */
const resizable = () => {
  const { innerWidth, innerHeight } = window;

  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

/** The homework there is, which a page deletes from. */
const listed = Atom.make<ReadonlyArray<HomeworkItem.Source>>(all);

function List() {
  const homework = useAtomValue(listed);
  const { chosen, choose, focuses, goOn, touch } = useChosen(homework, today);

  return (
    <>
      <Text>{`Liste mit ${String(chosen)}`}</Text>
      <Text>{`Fokus ${String(focuses)}`}</Text>
      <Button label="Die spätere" onPress={() => choose("later")} />
      <Button label="Blatt weg" onPress={() => goOn(false)} />
      <Button label="Blatt gelöscht" onPress={() => goOn(true)} />
      <Button label="Blatt berühren" onPress={() => touch("Second")} />
    </>
  );
}

function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [homework, setHomework] = useAtom(listed);

  useBesideList(id);

  return (
    <>
      <Text>{`Blatt ${id}`}</Text>
      <Button
        label="Löschen"
        onPress={() => setHomework(homework.filter((each) => each.id !== id))}
      />
    </>
  );
}

function Form() {
  const { id, aus } = useLocalSearchParams<{ id: string; aus?: string }>();

  return (
    <Button label="Speichern" onPress={() => router.dismissTo(HomeworkRoutes.afterEdit(id, aus))} />
  );
}

const app = () =>
  render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryProvider>
          <Stack screenOptions={{ headerShown: false }} />
        </RegistryProvider>
      ),
      "hausaufgaben/index": List,
      "hausaufgaben/[id]/index": Detail,
      "hausaufgaben/[id]/bearbeiten": Form,
    },
  });

it("a sheet chosen beside the list is the phone's page once it closes, with the list below", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await expect.element(view.getByText("Liste mit first")).toBeVisible();
  await view.getByRole("button", { name: "Die spätere" }).click();
  await expect.element(view.getByText("Liste mit later")).toBeVisible();

  await page.viewport(...folded);
  await expect.element(view.getByText("Blatt later")).toBeVisible();

  // One step back is the list, which stays: it doesn't lead to the sheet again.
  router.back();
  await expect.element(view.getByText("Liste mit later")).toBeVisible();
  await expect.element(view.getByText("Blatt later")).not.toBeInTheDocument();
  assert.isFalse(window.location.href.includes("ansicht"));
});

it("a homework's page becomes the list with its sheet as the phone opens, and back leaves both", async () => {
  await using _window = resizable();

  await page.viewport(...folded);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  router.push("/hausaufgaben/later");
  await expect.element(view.getByText("Blatt later")).toBeVisible();

  await page.viewport(...open);
  await expect.element(view.getByText("Liste mit later")).toBeVisible();
  await expect.element(view.getByText("Blatt later")).not.toBeInTheDocument();

  router.back();
  await expect.element(view.getByText("Übersicht")).toBeVisible();
});

it("an edit begun beside the list ends on the phone's page once folded, one step above the list", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await view.getByRole("button", { name: "Die spätere" }).click();
  await expect.element(view.getByText("Liste mit later")).toBeVisible();

  router.push(HomeworkRoutes.editBeside("later"));
  await expect.element(view.getByRole("button", { name: "Speichern" })).toBeVisible();
  await page.viewport(...folded);
  await view.getByRole("button", { name: "Speichern" }).click();
  await expect.element(view.getByText("Blatt later")).toBeVisible();

  router.back();
  await expect.element(view.getByText("Liste mit later")).toBeVisible();
  await expect.element(view.getByText("Blatt later")).not.toBeInTheDocument();
});

it("a homework deleted on its own page is not the one beside the list as the phone opens", async () => {
  await using _window = resizable();

  await page.viewport(...folded);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await expect.element(view.getByText("Liste mit first")).toBeVisible();
  router.push("/hausaufgaben/first");
  await view.getByRole("button", { name: "Löschen" }).click();
  router.back();

  await page.viewport(...open);
  await expect.element(view.getByText("Liste mit later")).toBeVisible();
});

it("a homework chosen beside the list and then deleted on its own page makes way for the first", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await view.getByRole("button", { name: "Die spätere" }).click();
  await page.viewport(...folded);
  await expect.element(view.getByText("Blatt later")).toBeVisible();
  await view.getByRole("button", { name: "Löschen" }).click();
  router.back();
  await expect.element(view.getByText("Liste mit first")).toBeVisible();

  await page.viewport(...open);
  await expect.element(view.getByText("Liste mit first")).toBeVisible();
});

it("a sheet takes the focus each time its row is pressed, and after the one touched before it left", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await expect.element(view.getByText("Fokus undefined")).toBeVisible();
  await view.getByRole("button", { name: "Die spätere" }).click();
  await expect.element(view.getByText("Fokus 1")).toBeVisible();
  await view.getByRole("button", { name: "Die spätere" }).click();
  await expect.element(view.getByText("Fokus 2")).toBeVisible();

  await view.getByRole("button", { name: "Blatt berühren" }).click();
  await view.getByRole("button", { name: "Blatt weg" }).click();
  await expect.element(view.getByText("Liste mit first")).toBeVisible();
  await expect.element(view.getByText("Fokus 3")).toBeVisible();
});

it("a deleted sheet is not the next one while the list still holds it, and hands the focus on", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/hausaufgaben");
  await expect.element(view.getByText("Liste mit first")).toBeVisible();
  await view.getByRole("button", { name: "Blatt gelöscht" }).click();
  await expect.element(view.getByText("Liste mit later")).toBeVisible();
  await expect.element(view.getByText("Fokus 1")).toBeVisible();
});
