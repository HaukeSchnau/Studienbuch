import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import { PagePhotos } from "@stu/domain-ui/homework/PagePhotos";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { Text } from "react-native";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { usePages } from "../../ui/TwoPages.tsx";
import { usePhotoInHand } from "./usePhotoInHand.ts";

const here = HomeworkPhoto.Picture.Here({ uri: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" });
const picture = Atom.make<HomeworkPhoto.Picture>(here);
const shown = Atom.make<"Beside" | "Own" | "None">("Beside");

function Photos({ on }: { readonly on: "Beside" | "Own" }) {
  const hand = usePhotoInHand("aufsatz", on);

  return (
    <PagePhotos
      photos={[{ id: "tafel", width: 3, height: 4, picture: useAtomValue(picture) }]}
      clip="green"
      reading={false}
      ownCopy={false}
      onRemove={() => undefined}
      onRemoveUnseen={() => undefined}
      hand={hand}
      insets={{ top: 0, bottom: 0 }}
      onFeel={() => undefined}
    />
  );
}

const wide = [1210, 834] as const;
const narrow = [500, 834] as const;

/** Beside the list and on its own, a homework is on two different pages. */
function Device() {
  const on = useAtomValue(shown);

  return (
    <>
      <Text>{usePages() === "One" ? "Eine Seite" : "Zwei Seiten"}</Text>
      {on === "None" ? null : <Photos key={on} on={on} />}
    </>
  );
}

it("a photo in the hand is still there on the page the homework moves to", async () => {
  const { innerWidth, innerHeight } = window;
  await using _window = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  const registry = AtomRegistry.make();

  await page.viewport(...wide);

  await using _view = await render(
    <RegistryContext.Provider value={registry}>
      <Device />
    </RegistryContext.Provider>,
  );

  const small = page.getByRole("button", { name: "Foto, groß ansehen" });
  const viewer = page.getByRole("button", { name: "Foto entfernen" });

  await userEvent.click(small);
  await expect.element(viewer).toBeVisible();

  registry.set(picture, HomeworkPhoto.Picture.Loading({ offline: false }));
  await page.viewport(...narrow);
  // The app moves the homework only once it knows the new width.
  await expect.element(page.getByText("Eine Seite")).toBeInTheDocument();
  registry.set(shown, "Own");
  await expect.element(viewer).not.toBeInTheDocument();
  registry.set(picture, here);
  await expect.element(viewer).toBeVisible();

  // Unfolded again, too.
  await page.viewport(...wide);
  await expect.element(page.getByText("Zwei Seiten")).toBeInTheDocument();
  registry.set(shown, "Beside");
  await expect.element(viewer).toBeVisible();

  // Left with a browser's back and visited again at once.
  registry.set(shown, "None");
  await expect.element(viewer).not.toBeInTheDocument();
  registry.set(shown, "Beside");
  await expect.element(small).toBeVisible();
  await expect.element(viewer).not.toBeInTheDocument();

  // And from the Übersicht, which opens a page of its own on a wide window too.
  await userEvent.click(small);
  await expect.element(viewer).toBeVisible();
  registry.set(shown, "None");
  await expect.element(viewer).not.toBeInTheDocument();
  registry.set(shown, "Own");
  await expect.element(small).toBeVisible();
  await expect.element(viewer).not.toBeInTheDocument();
});
