import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import { HomeworkDue, HomeworkForm } from "@stu/domain-ui/homework/HomeworkForm";
import { useHomeworkForm } from "@stu/domain-ui/homework/useHomeworkForm";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { SheetHeading } from "@stu/ui/SheetHeading";
import { Text } from "@stu/ui/Text";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useRef, type ComponentRef, type ReactNode } from "react";
import { View } from "react-native";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";
import { SettingsSwitch } from "./SettingsRow.tsx";
import { Sheet } from "./Sheet.tsx";
import { useConfirm } from "./useConfirm.tsx";

// The accessibility statement (/barrierefreiheit) says the focus is always visible. @stu/ui and
// @stu/domain-ui have no browser runner, so their parts of it are tested here too.

const step = Atom.make("");

/** What takes the focus by script: a dialog's question and a sheet's title. */
function Openers() {
  const confirm = useConfirm();
  const [heading, setHeading] = useAtom(step);
  const question = { title: "Hausaufgabe löschen?", paragraphs: [], proceed: "Löschen" };

  return (
    <>
      <Button label="Hausaufgabe" onPress={() => void confirm.ask(question)} />
      <Button label="Konto" onPress={() => setHeading("Konto erstellen")} />
      {heading === "" ? null : <Titled heading={heading} />}
      {confirm.dialog}
    </>
  );
}

function Titled({ heading }: { readonly heading: string }) {
  return <SheetHeading heading={heading} title={useFocusOnMount()} />;
}

/** Whether the browser draws its ring on what has the focus. */
const ringed = () => {
  const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement ?? document.body);

  return outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0;
};

it.each([
  { opener: "Hausaufgabe", takes: "Hausaufgabe löschen?" },
  { opener: "Konto", takes: "Konto erstellen" },
])("$takes has a focus ring after a key and none after a click", async ({ opener, takes }) => {
  for (const by of ["key", "click"] as const) {
    await using view = await render(
      <RegistryProvider>
        <Openers />
      </RegistryProvider>,
    );

    const button = view.getByRole("button", { name: opener });

    await expect.element(button).toBeVisible();

    if (by === "click") {
      await userEvent.click(button);
    } else {
      while (document.activeElement !== button.element()) await userEvent.tab();
      await userEvent.keyboard("{Enter}");
    }

    await expect.element(page.getByText(takes)).toBeVisible();
    await expect.poll(() => document.activeElement?.textContent).toBe(takes);
    expect(ringed()).toBe(by === "key");
  }
});

const day = Schema.decodeUnknownSync(CivilTime.PlainDate);

const nothing = () => undefined;

/** The homework sheet's form, with the button that opens its calendar. */
function Entering() {
  const values = { courseId: null, title: "", description: "", dueOn: null };
  const { form } = useHomeworkForm({ values, onSave: nothing, onFeel: nothing });
  const shared = { values, onChange: nothing, form, onFeel: nothing };

  // As in the sheet: above the button, and with its calendar in what scrolls.
  const due = (
    <HomeworkDue
      next={undefined}
      onNext={nothing}
      days={{ range: { start: day("2026-12-24"), end: day("2027-01-31") } }}
      today={day("2026-12-24")}
      {...shared}
    />
  );

  return (
    <>
      <HomeworkForm choices={[]} {...shared}>
        {form.calendar.open === undefined ? null : due}
      </HomeworkForm>
      {form.calendar.open === undefined ? due : null}
    </>
  );
}

it("the month's name takes the focus from the arrow that reaches the last month", async () => {
  await using view = await render(<Entering />);

  await userEvent.click(view.getByRole("button", { name: "Datum wählen" }));
  await expect.element(view.getByText("Dezember 2026")).toBeVisible();
  await userEvent.tab();
  await expect.element(view.getByRole("button", { name: "Nächster Monat" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");

  await expect.element(view.getByText("Januar 2027")).toBeVisible();
  await expect.poll(() => document.activeElement?.textContent).toBe("Januar 2027");
  expect(ringed()).toBe(true);

  // The picked day goes with the calendar.
  await userEvent.click(view.getByRole("button", { name: /^Freitag, 15\. Januar/ }));
  await expect.element(view.getByText("Januar 2027")).not.toBeInTheDocument();
  await expect.element(view.getByRole("button", { name: "Datum wählen" })).toHaveFocus();
});

it("a chip that closes the calendar keeps the focus", async () => {
  await using view = await render(<Entering />);

  await userEvent.click(view.getByRole("button", { name: "Datum wählen" }));
  await expect.element(view.getByText("Dezember 2026")).toBeVisible();
  await expect.element(view.getByRole("button", { name: "Datum wählen" })).toHaveFocus();
  await userEvent.click(view.getByRole("radio", { name: "Morgen" }));

  await expect.element(view.getByText("Dezember 2026")).not.toBeInTheDocument();
  await expect.element(view.getByRole("radio", { name: "Morgen" })).toHaveFocus();
});

it("a field that is typed into takes the calendar's room and keeps the focus", async () => {
  await using view = await render(<Entering />);

  await userEvent.click(view.getByRole("button", { name: "Datum wählen" }));
  await expect.element(view.getByText("Dezember 2026")).toBeVisible();
  await userEvent.click(view.getByRole("textbox", { name: "Was ist zu tun?" }));

  await expect.element(view.getByText("Dezember 2026")).not.toBeInTheDocument();
  await expect.element(view.getByRole("textbox", { name: "Was ist zu tun?" })).toHaveFocus();
});

const waiting = Atom.make(false);

/** A button whose action runs until the test ends it. */
function Waits({ action }: { readonly action: () => Promise<void> }) {
  const [running, setRunning] = useAtom(waiting);

  const run = async () => {
    setRunning(true);
    await action();
    setRunning(false);
  };

  return <Button label="Speichern" busy={running} onPress={() => void run()} />;
}

it("a button takes the focus back once its action ends", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();

  await using view = await render(
    <RegistryProvider>
      <Waits action={() => promise} />
    </RegistryProvider>,
  );

  const button = view.getByRole("button", { name: "Speichern" });

  await expect.element(button).toBeVisible();
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.element(button).toBeDisabled();

  resolve();

  await expect.element(button).toBeEnabled();
  await expect.element(button).toHaveFocus();
});

const sentAt = Atom.make(0);

/** A link that waits after its action, beside the line that says it worked, as "Neuen Code schicken". */
function Resend() {
  const [sent, setSent] = useAtom(sentAt);
  const told = useRef<ComponentRef<typeof View>>(null);

  return (
    <>
      <Link
        label={sent === 0 ? "Neuen Code schicken" : `Neuer Code in ${sent} s`}
        disabled={sent > 0}
        beside={told}
        onPress={() => setSent(60)}
      />
      <Link label="Eine Sekunde" onPress={() => setSent(sent - 1)} />
      <View ref={told} tabIndex={sent > 0 ? -1 : undefined}>
        <Text>{sent > 0 ? "Neuer Code ist da." : ""}</Text>
      </View>
    </>
  );
}

it("what a waiting link says takes its focus, and leaves it where the student goes next", async () => {
  await using view = await render(
    <RegistryProvider>
      <Resend />
    </RegistryProvider>,
  );

  await expect.element(view.getByRole("button", { name: "Neuen Code schicken" })).toBeVisible();
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement?.textContent).toBe("Neuer Code ist da.");
  expect(ringed()).toBe(true);

  await userEvent.click(view.getByRole("button", { name: "Eine Sekunde" }));
  await expect.element(view.getByText("Neuer Code in 59 s")).toBeVisible();
  expect(document.activeElement?.textContent).toBe("Eine Sekunde");
});

const loaded = Atom.make(false);

/** A sheet that shows a way out until its content is read, as the lesson's. */
function Lesson({ footer }: { readonly footer?: ReactNode }) {
  const [ready, setReady] = useAtom(loaded);

  return (
    <Sheet label="Stunde" onClose={() => undefined} footer={footer}>
      {ready ? (
        <Button label="Hausaufgabe eintragen" onPress={() => undefined} />
      ) : (
        <Link label="Schließen" onPress={() => setReady(true)} />
      )}
    </Sheet>
  );
}

it.each([
  { sheet: "a sheet", foot: "" },
  { sheet: "the new look's sheet", foot: "Speichern" },
])("$sheet keeps the focus when its content replaces what had it", async ({ foot }) => {
  await using _view = await render(
    <RegistryProvider>
      <Lesson footer={foot === "" ? undefined : <Text>{foot}</Text>} />
    </RegistryProvider>,
  );

  await expect.element(page.getByText("Schließen")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Schließen" })).toHaveFocus();
  // Firefox draws rings only once someone used Tab, which stays on the sheet's one control.
  await userEvent.tab();
  await expect.element(page.getByRole("button", { name: "Schließen" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");

  await expect.element(page.getByText("Hausaufgabe eintragen")).toBeVisible();
  await expect.poll(() => document.activeElement?.textContent).toBe(`Hausaufgabe eintragen${foot}`);
  expect(ringed()).toBe(true);
});

it("a switch in the settings is one stop for the keyboard", async () => {
  await using view = await render(
    <>
      <SettingsSwitch title="Absturzberichte senden" value onChange={() => undefined} />
      <Button label="Weiter" onPress={() => undefined} />
    </>,
  );

  await expect.element(view.getByText("Absturzberichte senden")).toBeVisible();
  await userEvent.tab();
  expect(document.activeElement?.textContent).toContain("Absturzberichte senden");
  await userEvent.tab();
  expect(document.activeElement?.textContent).toBe("Weiter");
});
