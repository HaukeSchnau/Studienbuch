import { RegistryContext } from "@effect/atom-react";
import { RecoveryCode } from "@stu/e2ee";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";

import { render } from "../../infra/testing/render.tsx";
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { SaveCardScreen } from "./SaveCardScreen.tsx";

// With two slips at home the student has to know which one is dead.
it("the page of a card that no longer counts names its code", async () => {
  const code = Redacted.make(new Uint8Array(16).fill(7));
  const text = RecoveryCode.text(code);

  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.keepsNothing, AsyncResult.success(false), { skipInitialRun: true }],
    ],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <SaveCardScreen
        accountId="lena"
        passed={false}
        card={{
          code,
          text,
          endsAtSaved: true,
          unsaved: true,
          replacing: false,
          replaced: true,
          late: false,
          typed: false,
        }}
      />
    </RegistryContext>,
  );

  await expect
    .element(view.getByLabelText(`Code: ${Redacted.value(text).split("-").join(", ")}`))
    .toBeInTheDocument();
  await expect
    .element(view.getByText(/Wirf nur den Zettel mit diesem Code weg\.$/u))
    .toBeInTheDocument();
});

// "Geräte und Schlüssel" has a main landmark of its own, which a second one inside it would hide.
it("on the keys' own page a card that no longer counts adds no main landmark", async () => {
  const code = Redacted.make(new Uint8Array(16).fill(7));

  await using view = await render(
    <RegistryContext value={AtomRegistry.make()}>
      <SaveCardScreen
        accountId="lena"
        passed={false}
        card={{
          code,
          text: RecoveryCode.text(code),
          endsAtSaved: true,
          unsaved: true,
          replacing: false,
          replaced: true,
          late: false,
          typed: false,
        }}
        onLeft={() => {}}
      />
    </RegistryContext>,
  );

  await expect.element(view.getByRole("button", { name: "Weiter" })).toBeVisible();
  expect(view.getByRole("main").elements()).toHaveLength(0);
});

// The device tried the card on a key it can't open, and the server had said nothing about the card.
// Here every key step of the device ends that way.
it("a card the device can't open the key with isn't called a dead one", async () => {
  const code = Redacted.make(new Uint8Array(16).fill(8));
  const noMatch = NotebookKeys.Problem.make({ reason: "no-match" });

  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.keepsNothing, AsyncResult.success(false), { skipInitialRun: true }],
      [KeysState.runtime("lena").layer, Layer.effectDiscard(Effect.fail(noMatch))],
    ],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <SaveCardScreen
        accountId="lena"
        passed={false}
        card={{
          code,
          text: RecoveryCode.text(code),
          endsAtSaved: false,
          unsaved: true,
          replacing: false,
          replaced: false,
          late: false,
          typed: false,
        }}
      />
    </RegistryContext>,
  );

  await expect.element(view.getByRole("button", { name: /^Ich habe ihn/u })).toBeInTheDocument();
  await expect.element(view.getByText(/Wirf nur den Zettel/u)).not.toBeInTheDocument();
});

// Another device made the notebook's first key while this one was offline. Its card opens nothing yet,
// and counts once the notebook is open here, so the page neither ends it nor calls it worthless.
it.each([
  {
    on: "a locked device",
    stands: NotebookKeys.Status.Locked({ opens: Option.none() }),
    key: "current",
    refused: "no-match",
    leads: 1,
    again: false,
  },
  {
    on: "a locked device that gets no second answer",
    stands: NotebookKeys.Status.Unanswered({ why: "busy" }),
    key: "current",
    refused: "no-match",
    leads: 1,
    again: false,
  },
  {
    on: "one unlocked since",
    stands: NotebookKeys.Status.Unlocked(),
    key: "current",
    refused: "no-match",
    leads: 0,
    again: false,
  },
  // The renewed key reaches it only once the student unlocks, and no other try helps.
  {
    on: "one with an older key",
    stands: NotebookKeys.Status.Unlocked(),
    key: "behind",
    refused: "renewal-due",
    leads: 1,
    again: false,
  },
  // A renewal under way ends by itself, so there the next try does help.
  {
    on: "one whose key is being renewed",
    stands: NotebookKeys.Status.Unlocked(),
    key: "current",
    refused: "renewal-due",
    leads: 0,
    again: true,
  },
] as const)("a press refused leads to unlocking where only that helps: on $on", async (row) => {
  const code = Redacted.make(new Uint8Array(16).fill(9));
  const text = RecoveryCode.text(code);

  const refused = NotebookKeys.Problem.make({ reason: row.refused });

  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.keepsNothing, AsyncResult.success(false), { skipInitialRun: true }],
      [KeysState.stands, row.key],
      [KeysState.runtime("lena").layer, Layer.effectDiscard(Effect.fail(refused))],
      [KeysState.status("lena"), AsyncResult.success(row.stands), { skipInitialRun: true }],
      // The step after the press, which a refused press never reaches.
      [KeysState.cardSaved("lena"), AsyncResult.initial(false), { skipInitialRun: true }],
    ],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <SaveCardScreen
        accountId="lena"
        passed={false}
        card={{
          code,
          text,
          endsAtSaved: true,
          unsaved: true,
          replacing: false,
          replaced: false,
          late: false,
          typed: false,
        }}
      />
    </RegistryContext>,
  );

  await expect
    .element(view.getByLabelText(`Code: ${Redacted.value(text).split("-").join(", ")}`))
    .toBeInTheDocument();
  await expect.element(view.getByRole("button", { name: /^Ich habe ihn/u })).toBeEnabled();

  expect(view.getByText("Notizbuch entsperren").elements()).toHaveLength(row.leads);
  expect(view.getByText(/Versuch es gleich noch einmal/u).elements().length > 0).toBe(row.again);
  expect(view.getByText(/Wirf nur den Zettel|passt nicht zu deinem Konto/u).elements()).toEqual([]);
});
