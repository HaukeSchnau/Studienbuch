import { RegistryContext } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { render } from "../../infra/testing/render.tsx";
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "../keys/KeysState.ts";
import type { NotebookKeys } from "../keys/NotebookKeys.ts";
import { CardStep } from "./CardStep.tsx";

const accountId = "skips-lena";

const device: NotebookKeys.Method = {
  kind: "device",
  thisDevice: true,
  since: DateTime.makeUnsafe("2026-12-25T08:00:00Z"),
};

const onlyThisDevice = AsyncResult.success<NotebookKeys.Summary>({
  securedBy: "this-device",
  methods: [device],
});

const withPasskey = AsyncResult.success<NotebookKeys.Summary>({
  securedBy: "card-or-passkey",
  methods: [device, { ...device, kind: "prf", thisDevice: false }],
});

const unknown = AsyncResult.initial<NotebookKeys.Summary>();

/**
 * The card step on a device the student keeps, with what the server said opens the notebook. A page
 * can't turn into a private window, so a test names how that one keeps its data.
 */
const cardStep = (
  summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>,
  { privateWindow = false, newPassword = false, passkey = false, waysInFail = false } = {},
) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.keepsNothing, AsyncResult.success(false)],
      [KeysState.summary(accountId), summary],
      [
        KeysState.newPasswordUntil(accountId),
        AsyncResult.success(
          newPassword
            ? Option.some({
                until: device.since,
                now: DateTime.subtract(device.since, { hours: 9 }),
              })
            : Option.none(),
        ),
      ],
      [
        KeysState.waysIn(accountId),
        waysInFail
          ? AsyncResult.failure(Cause.die("no answer"))
          : AsyncResult.success({ password: true, passkey, card: false }),
      ],
      ...(privateWindow
        ? [[StoragePersistence.state(false), AsyncResult.success("memory only")] as const]
        : []),
    ],
  });

  return render(
    <RegistryContext.Provider value={registry}>
      <CardStep accountId={accountId} summary={summary} onPassed={() => {}} />
    </RegistryContext.Provider>,
  );
};

/** The browser's answer when the app asks it to keep the data. */
const answers = (persist: () => Promise<boolean>) =>
  vi.spyOn(navigator.storage, "persist").mockImplementation(persist);

/** Safari's version on the home screen, while the test holds it. */
const onHomeScreen = () => {
  Object.defineProperty(navigator, "standalone", { configurable: true, value: true });

  return { [Symbol.dispose]: () => void Reflect.deleteProperty(navigator, "standalone") };
};

const granted = () => Promise.resolve(true);
const refused = () => Promise.resolve(false);
const unanswered = () => new Promise<boolean>(() => {});

// A browser may delete the notebook by itself, so nobody starts one there that only it opens.
it.each([
  { when: "the browser refused to keep the data", persist: refused, summary: onlyThisDevice },
  { when: "the browser hasn't answered yet", persist: unanswered, summary: onlyThisDevice },
  { when: "the server hasn't said what opens it", persist: refused, summary: unknown },
])("the first start needs the card while $when", async ({ persist, summary }) => {
  using _ = answers(persist);
  await using view = await cardStep(summary);

  await expect.element(view.getByText(/kann Studienbuch von selbst löschen/u)).toBeVisible();
  await expect.element(view.getByText("Ich riskiere den Verlust")).not.toBeInTheDocument();
});

it("the first start needs the card in a private window", async () => {
  await using view = await cardStep(onlyThisDevice, { privateWindow: true });

  await expect
    .element(view.getByText(/In einem privaten Fenster brauchst du die Karte/u))
    .toBeVisible();
  await expect.element(view.getByText("Ich riskiere den Verlust")).not.toBeInTheDocument();
});

it.each([
  { when: "the browser keeps the data", persist: granted, summary: onlyThisDevice },
  { when: "a passkey opens the notebook", persist: refused, summary: withPasskey },
])("the card can wait when $when", async ({ persist, summary }) => {
  using _ = answers(persist);
  await using view = await cardStep(summary);

  await view.getByText("Ich riskiere den Verlust").click();
  await expect.element(view.getByText("Ohne Notfallkarte weiter?")).toBeVisible();
});

it("the card can wait on the home screen, though WebKit refuses to keep the data there", async () => {
  using _home = onHomeScreen();
  using _ = answers(refused);
  await using view = await cardStep(onlyThisDevice);

  await view.getByText("Ich riskiere den Verlust").click();
  await expect
    .element(view.getByText(/oder löschst du die App, sind deine Einträge weg/u))
    .toBeVisible();
});

// For a day after "Passwort vergessen?" the password adds no card, so asking for one would hold the
// student up at the first start (ADR 0056).
it("the card can wait while a reset password can't add one, unless a passkey confirms", async () => {
  using _ = answers(refused);

  {
    await using view = await cardStep(onlyThisDevice, { newPassword: true, passkey: true });

    await expect.element(view.getByText(/kann Studienbuch von selbst löschen/u)).toBeVisible();
  }

  await using view = await cardStep(onlyThisDevice, { newPassword: true });

  await view.getByText("Ich riskiere den Verlust").click();
  await expect.element(view.getByText(/Dein Browser kann Studienbuch von selbst/u)).toBeVisible();
});

// Nothing asks again while the step shows, so one lost request would hold the student up for a day.
it("the card can wait after a reset when nobody can say what else confirms", async () => {
  using _ = answers(refused);
  await using view = await cardStep(onlyThisDevice, { newPassword: true, waysInFail: true });

  await expect.element(view.getByText("Ich riskiere den Verlust")).toBeVisible();
});
