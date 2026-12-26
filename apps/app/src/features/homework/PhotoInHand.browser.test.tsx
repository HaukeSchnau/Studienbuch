import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import { PagePhotos } from "@stu/domain-ui/homework/PagePhotos";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";

const here = HomeworkPhoto.Picture.Here({ uri: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" });
const picture = Atom.make<HomeworkPhoto.Picture>(here);
const folded = Atom.make(false);

function Photos() {
  const [holds, onHold] = useAtom(HomeworkPhotos.inHand("aufsatz"));

  return (
    <PagePhotos
      photos={[{ id: "tafel", width: 3, height: 4, picture: useAtomValue(picture) }]}
      clip="green"
      reading={false}
      ownCopy={false}
      onRemove={() => undefined}
      onRemoveUnseen={() => undefined}
      hand={{ holds, onHold }}
      insets={{ top: 0, bottom: 0 }}
      onFeel={() => undefined}
    />
  );
}

/** Beside the list and on its own, a homework is on two different pages. */
const Device = () => <Photos key={useAtomValue(folded) ? "own page" : "beside the list"} />;

it("a photo in the hand is still there on the page the homework moves to", async () => {
  const registry = AtomRegistry.make();

  await using _view = await render(
    <RegistryContext.Provider value={registry}>
      <Device />
    </RegistryContext.Provider>,
  );

  const viewer = page.getByRole("button", { name: "Foto entfernen" });

  await userEvent.click(page.getByRole("button", { name: "Foto, groß ansehen" }));
  await expect.element(viewer).toBeVisible();

  registry.set(picture, HomeworkPhoto.Picture.Loading({ offline: false }));
  registry.set(folded, true);
  await expect.element(viewer).not.toBeInTheDocument();
  registry.set(picture, here);
  await expect.element(viewer).toBeVisible();
});
