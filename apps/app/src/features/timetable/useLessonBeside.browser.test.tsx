import { RegistryProvider, useAtom } from "@effect/atom-react";
import { assert, expect, it } from "@effect/vitest";
import { Perch } from "@stu/ui/Perch";
import { Press } from "@stu/ui/Press";
import { PerchesContext } from "@stu/ui/usePerch";
import * as Atom from "effect/reactivity/Atom";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { useBesidePage, useLessonBeside } from "./useLessonBeside.ts";

const folded = [466, 678] as const;
const open = [852, 883] as const;

const mark = { art: undefined, letters: "Ma", seed: 1, slot: "blue" } as const;

/** The test's window, which gets its size back once the test ends. */
const resizable = () => {
  const { innerWidth, innerHeight } = window;

  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

/** Whether the timetable is read, which a page that was just loaded waits for. */
const read = Atom.make(true);

function Week() {
  const [there, setThere] = useAtom(read);
  const { perches, open: show, chosen, beside } = useLessonBeside();
  const { page: ref, onLayout, lying, close } = beside;

  const lesson = (id: string) => (
    <Press
      accessibilityRole="button"
      accessibilityLabel={id}
      onPress={() => show({ id, mark })}
      style={{ width: 120, height: 80 }}
    >
      <Perch id={id}>
        <Text>{id}</Text>
      </Perch>
    </Press>
  );

  return (
    <View ref={ref} onLayout={onLayout} style={{ flex: 1 }}>
      <PerchesContext value={perches}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {there ? lesson("montag") : <View />}
          {there ? lesson("freitag") : null}
        </View>
      </PerchesContext>
      <Press accessibilityRole="button" onPress={() => setThere(!there)}>
        <Text>Plan</Text>
      </Press>
      <Text>{`Woche mit ${String(chosen)}`}</Text>
      {lying === undefined || lying.leaves ? null : (
        <Text onPress={close}>{`${lying.id} ${lying.place.left > 0 ? "rechts" : "links"}`}</Text>
      )}
    </View>
  );
}

function Sheet() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return useBesidePage(id) ? null : <Text>{`Blatt ${id}`}</Text>;
}

const app = () =>
  render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryProvider>
          <Stack screenOptions={{ headerShown: false }} />
        </RegistryProvider>
      ),
      woche: Week,
      "stunden/[id]": Sheet,
    },
  });

it("a lesson's sheet stands on the half that wasn't tapped, and a second tap takes it away", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/woche");
  await view.getByRole("button", { name: "montag" }).click();
  await expect.element(view.getByText("montag rechts")).toBeVisible();
  await view.getByRole("button", { name: "freitag" }).click();
  await expect.element(view.getByText("freitag links")).toBeVisible();

  await view.getByRole("button", { name: "freitag" }).click();
  await expect.element(view.getByText("Woche mit undefined")).toBeVisible();
  await expect.element(view.getByText("freitag links")).not.toBeInTheDocument();
});

it("folding makes it the phone's sheet over the week, and unfolding brings it back beside", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/woche");
  await view.getByRole("button", { name: "freitag" }).click();
  await expect.element(view.getByText("freitag links")).toBeVisible();

  await page.viewport(...folded);
  await expect.element(view.getByText("Blatt freitag")).toBeVisible();

  await page.viewport(...open);
  await expect.element(view.getByText("freitag links")).toBeVisible();
  await expect.element(view.getByText("Blatt freitag")).not.toBeInTheDocument();

  // Closed on the phone it stays closed.
  await page.viewport(...folded);
  await expect.element(view.getByText("Blatt freitag")).toBeVisible();
  router.back();
  await expect.element(view.getByText("Woche mit undefined")).toBeVisible();
  await expect.element(view.getByText("Blatt freitag")).not.toBeInTheDocument();
  assert.isFalse(window.location.href.includes("stunde="));
});

it("a lesson in the address gets its side once the plan is read", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await app();

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  router.push("/woche");
  await view.getByRole("button", { name: "Plan" }).click();
  router.setParams({ stunde: "freitag" });
  await expect.element(view.getByText("Woche mit freitag")).toBeVisible();
  await expect.element(view.getByText("freitag rechts")).toBeVisible();

  await view.getByRole("button", { name: "Plan" }).click();
  await expect.element(view.getByText("freitag links")).toBeVisible();
});
