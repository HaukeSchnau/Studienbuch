import { assert, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { Button } from "@stu/ui/Button";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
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

function List() {
  const { chosen, choose } = useChosen(all, today);

  return (
    <>
      <Text>{`Liste mit ${String(chosen)}`}</Text>
      <Button label="Die spätere" onPress={() => choose("later")} />
    </>
  );
}

function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();

  useBesideList(id);

  return <Text>{`Blatt ${id}`}</Text>;
}

const app = () =>
  render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => <Stack screenOptions={{ headerShown: false }} />,
      "hausaufgaben/index": List,
      "hausaufgaben/[id]": Detail,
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
