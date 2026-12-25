import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { KeyStop } from "./KeyStop.tsx";
import { KeysState } from "./KeysState.ts";
import type { NotebookKeys } from "./NotebookKeys.ts";

const accountId = "lena";
const backup = Option.some(DateTime.makeUnsafe("2026-12-20T03:00:00Z"));

// The review of the devices happens here, or on the device that holds the keys this one lacks.
it.each<{
  readonly reason: NotebookKeys.Reason;
  readonly entryWaits: boolean;
  readonly says: string;
  readonly leads: ReadonlyArray<string>;
}>([
  {
    reason: "unreviewed",
    entryWaits: false,
    says: "Bestätige zuerst, welche Geräte dir gehören.",
    leads: ["Kurz bestätigen"],
  },
  {
    reason: "elsewhere",
    entryWaits: true,
    says: "Öffne Studienbuch auf dem anderen Gerät, das du seitdem benutzt hast,",
    leads: ["Hilfe holen"],
  },
  {
    reason: "elsewhere",
    entryWaits: false,
    says: "Mach es auf einem Gerät, das dein Notizbuch öffnet.",
    leads: [],
  },
  {
    reason: "locked",
    entryWaits: false,
    says: "Entsperre zuerst dein Notizbuch.",
    leads: ["Notizbuch entsperren"],
  },
])(
  "$reason, while an entry waits for another device: $entryWaits",
  async ({ reason, entryWaits, says, leads }) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [
          KeysState.entryWaits(accountId),
          AsyncResult.success(entryWaits),
          { skipInitialRun: true },
        ],
        [KeysState.restoredTo(accountId), AsyncResult.success(backup), { skipInitialRun: true }],
      ],
    });

    await using view = await render(
      <RegistryContext value={registry}>
        <KeyStop accountId={accountId} reason={reason} />
      </RegistryContext>,
    );

    await expect.element(view.getByText(says, { exact: false }).first()).toBeInTheDocument();

    const links = ["button", "link"].flatMap((role) =>
      view
        .getByRole(role === "link" ? "link" : "button")
        .elements()
        .map((each) => each.textContent),
    );

    expect(links).toEqual(leads);
    registry.dispose();
  },
);
