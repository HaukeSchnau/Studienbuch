/// <reference lib="dom" />
import { expect, it } from "@effect/vitest";
import { page } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";
import { SettingsRow } from "./SettingsRow.tsx";

it("says that a row whose press still runs is busy, by its own name, and can't be pressed", async () => {
  await render(<SettingsRow title="Entfernen" busy onPress={() => expect.unreachable()} />);

  const row = page.getByRole("button", { name: "Entfernen", exact: true });

  await expect.element(row).toBeDisabled();
  await expect.element(row).toHaveAttribute("aria-busy", "true");
});
