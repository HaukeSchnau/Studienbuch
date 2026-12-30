import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";

import { HandOver } from "../../infra/device/HandOver.ts";
import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { render } from "../../infra/testing/render.tsx";
import { AccountState } from "../account/AccountState.ts";
import { CardPdfButton } from "./CardPdfButton.tsx";

it("a card whose print view didn't open says so until the next press", async () => {
  let opens = false;

  const print = HandOver.printed(() =>
    // oxlint-disable-next-line schnau/no-throwing-errors -- the print view refuses as the native module does
    opens ? Promise.resolve() : Promise.reject(new Error("No print service")),
  );

  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.keepsNothing, AsyncResult.success(false), { skipInitialRun: true }],
      [PdfFile.handOver, Option.some(print)],
    ],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <CardPdfButton text={Redacted.make("0000-0000-0000-0000-0000-0000-0000")} />
    </RegistryContext>,
  );

  const button = view.getByRole("button", { name: "Als PDF sichern oder drucken" });

  const failed = view.getByText(
    "Die Druckansicht hat sich nicht geöffnet. Versuch es noch einmal, oder schreib den Code ab.",
  );

  await button.click();
  await expect.element(failed).toBeVisible();

  opens = true;
  await button.click();
  await expect.element(failed).not.toBeInTheDocument();
});
