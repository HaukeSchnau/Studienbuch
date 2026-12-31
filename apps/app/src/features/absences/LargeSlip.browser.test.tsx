import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { describe, expect, it, vi } from "@effect/vitest";
import { Absence, CivilTime, Course, Signature } from "@stu/core";
import type { NamedSigner, Slip } from "@stu/domain-ui/absence/AbsenceSlip";
import { HeadRow, LargeSlip, SlipLines } from "@stu/domain-ui/absence/LargeSlip";
import { SignatureField } from "@stu/domain-ui/signature/SignatureField";
import {
  type SignatureDrawing,
  useSignatureDrawing,
} from "@stu/domain-ui/signature/useSignatureDrawing";
import { Ports } from "@stu/sync/client";
import { Frame } from "@stu/ui/Frame";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { router, Stack } from "expo-router";
import { useEffect } from "react";
import { flushSync } from "react-dom";
import { Dimensions, Text, View } from "react-native";

import { type Locator, page as frame } from "vite-plus/test/browser";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { fakeTimers, press } from "../../infra/testing/fake-timers.ts";
import { render, type Screen } from "../../infra/testing/render.tsx";
import { AbsenceSignaturesScreen } from "./AbsenceSignaturesScreen.tsx";
import { AbsenceSignScreen } from "./AbsenceSignScreen.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesScreen } from "./AbsencesScreen.tsx";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * Waits for a value of the page. The slip measures itself and lays out again, up to three times, and on a busy
 * machine that takes longer than the second a poll waits by itself. A value that stays wrong fails all the same.
 */
const settled = <A,>(look: () => A) => expect.poll(look, { timeout: 5000 });

const pad = (screen: Screen) => screen.getByRole("img", { name: /^Feld zum Unterschreiben/ });

type Spot = readonly [x: number, y: number];

/** The mouse at a spot of the field, given as shares of its width and height. */
const mouse = (screen: Screen, kind: "mousedown" | "mousemove" | "mouseup", [x, y]: Spot) => {
  const field = pad(screen).element();
  const box = field.getBoundingClientRect();

  field.dispatchEvent(
    new MouseEvent(kind, {
      bubbles: true,
      cancelable: true,
      buttons: kind === "mouseup" ? 0 : 1,
      clientX: box.left + x * box.width,
      clientY: box.top + y * box.height,
    }),
  );
};

const stroke = (screen: Screen, first: Spot, ...rest: ReadonlyArray<Spot>) => {
  mouse(screen, "mousedown", first);

  for (const spot of rest) mouse(screen, "mousemove", spot);

  mouse(screen, "mouseup", rest.at(-1) ?? first);
};

/** Draws once the field knows its size, as no finger is as quick as a test. */
const signsOn = async (screen: Screen) => {
  await settled(() => pad(screen).element().querySelector('svg[viewBox="0 0 1 1"]')).toBeNull();

  stroke(screen, [0.2, 0.8], [0.3, 0.1], [0.5, 0.75]);
};

/**
 * Notes the window's width once the field hears touches by it: on the web it gets its handlers in an effect,
 * and effects run from the inside out.
 */
export function useNotedWidth(widths: Array<number>) {
  const { width } = Frame.useFrame();

  useEffect(() => {
    widths.push(width);
  }, [widths, width]);
}

describe("a drawing", () => {
  const folded = { width: 358, height: 446 };
  const unfolded = { width: 640, height: 540 };
  const small = { width: 288, height: 180 };

  const drawn = async () => {
    // The page scrolls nowhere, which would end a stroke.
    await frame.viewport(900, 900);
    const registry = AtomRegistry.make();
    const page = Atom.make(folded).pipe(Atom.keepAlive);
    const drawings: Array<SignatureDrawing> = [];
    const widths: Array<number> = [];

    function Field() {
      const drawing = useSignatureDrawing(Signature.maxLength);

      drawings.push(drawing);
      useNotedWidth(widths);

      return (
        <View style={useAtomValue(page)}>
          <SignatureField drawing={drawing} name="Eltern" least={110} />
        </View>
      );
    }

    const screen = await render(
      <RegistryContext.Provider value={registry}>
        <Field />
      </RegistryContext.Provider>,
    );

    const field = () => pad(screen).element().getBoundingClientRect();

    /** The drawing has a field of `width` once it shows as much as that field holds. */
    const laid = (width: number) =>
      settled(() => {
        const { viewBox = "" } = drawings.at(-1) ?? {};
        const [, , wide = 0, high = 1] = viewBox.split(" ").map(Number);

        return (
          field().width === width - 32 &&
          Math.abs(wide / high - field().width / field().height) < 0.01
        );
      }).toBe(true);

    await laid(folded.width);

    return {
      screen,
      stored: () =>
        Option.getOrUndefined(Option.flatMap(Arr.last(drawings), (last) => last.signature())),
      /** The window's, as the field last heard of it. */
      pageWidth: () => widths.at(-1),
      ink: () => screen.container.querySelector("path[stroke-width]")?.getBoundingClientRect(),
      field,
      fold: async (to: typeof folded) => {
        registry.set(page, to);
        await laid(to.width);
      },
    };
  };

  it("is saved as it was drawn, however often the phone folds meanwhile", async () => {
    const { screen, stored, ink, field, fold } = await drawn();
    await using _ = screen;

    stroke(screen, [0.2, 0.8], [0.3, 0.1], [0.5, 0.75], [0.7, 0.3]);
    await settled(stored).toBeDefined();
    const before = stored();

    for (const size of [unfolded, small, folded]) {
      await fold(size);
      expect(stored()).toBe(before);

      // All of it still lies on the field, also on a lower one.
      await settled(() => {
        const [is, on] = [ink(), field()];

        return is !== undefined && is.top >= on.top && is.bottom <= on.bottom;
      }).toBe(true);
    }
  });

  it("takes a stroke on all of the field, also where the line and the name stand", async () => {
    const { screen, field } = await drawn();
    await using _ = screen;
    const { left, top, width, height } = field();

    // On the phones a touch is measured from the view it hits, so nothing on the pad may take one.
    for (const [x, y] of [
      [0.1, 0.05],
      [0.05, 0.84],
      [0.5, 0.5],
      [0.5, 0.92],
      [0.95, 0.99],
    ] satisfies ReadonlyArray<Spot>) {
      expect(document.elementFromPoint(left + x * width, top + y * height)).toBe(
        pad(screen).element(),
      );
    }
  });

  it.each([
    { what: "folds", window: 900 },
    { what: "only moves the field, as a wider window does", window: 1100 },
  ])("ends a stroke when the phone $what under the finger", async ({ window: wide }) => {
    const { screen, stored, pageWidth, fold } = await drawn();
    await using _ = screen;

    // Both strokes near the line, so the second one doesn't move the first in the stored box.
    mouse(screen, "mousedown", [0.1, 0.8]);
    mouse(screen, "mousemove", [0.2, 0.8]);
    await settled(stored).toBeDefined();
    const before = stored();

    await (wide === 900 ? fold(unfolded) : frame.viewport(wide, 900));
    await settled(pageWidth).toBe(wide);
    mouse(screen, "mousemove", [0.8, 0.8]);
    mouse(screen, "mouseup", [0.8, 0.8]);
    stroke(screen, [0.3, 0.75], [0.6, 0.75]);

    await settled(() => stored()?.split("M").length).toBe(3);
    // A stroke that went on would have more points before the next one starts.
    expect(stored()).toMatch(new RegExp(`^${before}M`, "u"));
  });
});

const day = Schema.decodeSync(CivilTime.PlainDate);
const today = day("2026-12-08");

const signature = (number: number): Signature.Drawn => ({
  id: Signature.Id.make(`00000000-0000-4000-8000-${String(number).padStart(12, "0")}`),
  strokes: Signature.Strokes.make("M120 210l300 -90 200 60"),
  signedOn: today,
});

describe("the large slip", () => {
  const signer = (
    who: "parent" | "Deutsch" | "Mathematik",
    status: NamedSigner["status"],
    more: Partial<NamedSigner> = {},
  ): NamedSigner => ({
    signer:
      who === "parent"
        ? Absence.Parent.make({})
        : Absence.Teacher.make({ courseId: Course.Id.make(who) }),
    whose: who === "parent" ? "parent" : { course: who },
    name: who === "parent" ? "Eltern" : who,
    status,
    drawn: status === "Missing" ? undefined : signature(who === "parent" ? 1 : who.length),
    due: false,
    ...more,
  });

  const slip = (signers: ReadonlyArray<NamedSigner>): Slip => ({
    id: "a",
    days: { start: day("2026-12-07"), end: day("2026-12-07") },
    reason: "krank",
    lessons: 2,
    courses: ["Deutsch", "Mathematik"],
    brief: ["Deutsch", "Mathe"],
    waiting: false,
    signers,
    excused: signers.every(({ status }) => status === "Signed"),
  });

  const open = slip([
    signer("parent", "Signed"),
    signer("Deutsch", "Missing", { due: true }),
    signer("Mathematik", "Missing", { due: true }),
  ]);

  const one = slip([
    signer("parent", "Signed"),
    signer("Deutsch", "Signed"),
    signer("Mathematik", "Missing", { due: true }),
  ]);

  const all = slip([
    signer("parent", "Signed"),
    signer("Deutsch", "Signed"),
    signer("Mathematik", "Signed"),
  ]);

  const shown = async (first: Slip) => {
    const registry = AtomRegistry.make();
    const state = Atom.make({ slip: first, visible: true, landed: 0 }).pipe(Atom.keepAlive);
    const heard: Array<string> = [];

    function Page() {
      const { slip: now, visible, landed } = useAtomValue(state);

      return (
        <LargeSlip slip={now}>
          <SlipLines
            slip={now}
            today={today}
            visible={visible}
            landed={landed}
            onSign={(who) => heard.push(`signs ${who._tag}`)}
            onRemove={({ name }) => heard.push(`removes ${name}`)}
            onStamp={() => heard.push("stamp")}
            onReveal={(place) => heard.push(`reveals ${place.textContent}`)}
          />
        </LargeSlip>
      );
    }

    return {
      heard,
      set: (next: { readonly slip: Slip; readonly visible: boolean; readonly landed?: number }) =>
        flushSync(() => registry.set(state, { landed: 0, ...next })),
      screen: await render(
        <RegistryContext.Provider value={registry}>
          <Page />
        </RegistryContext.Provider>,
      ),
    };
  };

  /** The held clock moves on, and all it brings is drawn. */
  const pass = (time: number) => {
    for (let at = 0; at < time; at += 50) flushSync(() => vi.advanceTimersByTime(50));
  };

  it("has whose signature it gets above the field where not all its words fit, until the page is higher", async () => {
    const { innerWidth, innerHeight } = window;

    await using _window = {
      [Symbol.asyncDispose]: () => frame.viewport(innerWidth, innerHeight),
    };

    await frame.viewport(360, 728);

    function Page() {
      return (
        <View style={{ height: Frame.useFrame().height - 340 }}>
          <LargeSlip
            slip={open}
            fills
            still
            words={() => (
              <HeadRow line={30}>
                <Text>Gib das Gerät weiter.</Text>
              </HeadRow>
            )}
          >
            <View testID="feld" style={{ flexGrow: 1, minHeight: 300 }} />
          </LargeSlip>
        </View>
      );
    }

    await using screen = await render(<Page />);
    const at = (place: Locator) => place.element().getBoundingClientRect();
    const [words, lessons] = [screen.getByText(/^Gib das/), screen.getByText(/^2 Stunden/)];

    await settled(() => at(words).bottom - at(lessons).top).toBeLessThanOrEqual(0);
    expect(at(words).bottom).toBeLessThanOrEqual(at(screen.getByTestId("feld")).top);

    await frame.viewport(360, 900);
    await settled(() => at(lessons).bottom - at(words).top).toBeLessThanOrEqual(0);
  });

  const two = ["Bio", "Gesch.", "Kunst", "Mathe"];

  // On the phones a head with a basis of its own kept the height of the page it opened on: their layout engine
  // takes a view's `flexBasis` once and leaves out every later one. A browser takes them all, so this holds the
  // style as well.
  it("has all its words above the field when the phone folds and opens again", async () => {
    const page = Atom.make({ width: 852, height: 800 }).pipe(Atom.keepAlive);
    const registry = AtomRegistry.make();

    function Page() {
      const size = useAtomValue(page);

      return (
        <Frame.Provider value={size}>
          <View style={{ width: Math.min(size.width - 32, 640), height: size.height - 200 }}>
            <LargeSlip
              slip={{ ...open, lessons: 4, brief: two }}
              fills
              still
              words={() => (
                <HeadRow line={26}>
                  <Text>Gib das Gerät jetzt deiner Lehrkraft.</Text>
                </HeadRow>
              )}
              field={() => <View testID="feld" style={{ flexGrow: 1, minHeight: 200 }} />}
            />
          </View>
        </Frame.Provider>
      );
    }

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <Page />
      </RegistryContext.Provider>,
    );

    const at = (place: Locator) => place.element().getBoundingClientRect();
    const [words, lessons] = [screen.getByText(/^Gib das/), screen.getByText(/^4 Stunden/)];
    const field = screen.getByTestId("feld");

    for (const [width, wraps] of [
      [852, false],
      [390, true],
      [852, false],
    ] as const) {
      registry.set(page, { width, height: 800 });

      await settled(() => ({
        wraps: at(lessons).height > 40,
        inView: Math.max(at(words).bottom, at(lessons).bottom) <= at(field).top + 1,
      })).toEqual({ wraps, inView: true });

      const head = field.element().previousElementSibling ?? document.body;

      expect(getComputedStyle(head).flexBasis).toBe("auto");
      expect(lessons.element().textContent).toBe(`4 Stunden, krank. ${two.join(", ")}`);
    }
  });

  const three = [...two, "Deutsch", "Englisch", "Erdkunde", "Französisch"];
  const five = [...three, "Informatik", "Musik", "Physik", "Religion", "Seminarfach", "Spanisch"];

  // The paper of the smallest phone, 360 x 592 points without its bars, and at each step the least of the field
  // with "Zeichnung löschen" below, both as the signing page has them.
  const usual = { text: 1, paper: 398, field: [245, 204, 204, 158] };
  const largest = { text: 2, paper: 348, field: [176, 176, 176, 158] };

  it.each([
    { list: "two lines", brief: two, ...usual, whole: true },
    { list: "three lines", brief: three, ...usual, whole: true },
    { list: "five lines", brief: five, ...usual, whole: false },
    { list: "two lines", brief: two, ...largest, whole: true },
    { list: "three lines", brief: three, ...largest, whole: false },
  ])(
    "never shows half a list of courses: $list, text times $text",
    async ({ brief, text, paper, field, whole }) => {
      // A browser has no text size of its own, and forgets this one as soon as it hears of another window size.
      // So the slip gets its page by hand, once the window of the test before has gone.
      await settled(() => Dimensions.get("window").width).toBe(window.innerWidth);
      const own = Dimensions.get("window");

      Object.assign(own, { fontScale: text });

      using _own = { [Symbol.dispose]: () => Object.assign(own, { fontScale: 1 }) };
      const grown: Array<number> = [];

      await using screen = await render(
        <Frame.Provider value={{ width: 360, height: 592 }}>
          <View style={{ width: 328, height: paper }}>
            <LargeSlip
              slip={{ ...open, lessons: 4, brief }}
              fills
              still
              // Whose signature it is, which gets higher and breaks into more lines as it grows.
              words={(_, grows) => {
                grown.push(grows);

                return <View testID="wessen" style={{ height: 76 * grows ** 2 }} />;
              }}
              field={(step) => (
                <View testID="feld" style={{ flexGrow: 1, minHeight: field[step] }} />
              )}
            />
          </View>
        </Frame.Provider>,
      );

      const at = (place: Locator) => place.element().getBoundingClientRect();
      const lessons = screen.getByText(/^4 Stunden/);

      // All the head says is in view, and it says all of the list or nothing of it.
      await settled(
        () =>
          Math.max(at(lessons).bottom, at(screen.getByTestId("wessen")).bottom) -
          at(screen.getByTestId("feld")).top,
      ).toBeLessThanOrEqual(1);
      expect(grown[0]).toBe(Math.min(text, 1.5));
      expect(Dimensions.get("window").fontScale).toBe(text);
      expect(lessons.element().textContent).toBe(
        `4 Stunden, krank.${whole ? ` ${brief.join(", ")}` : ""}`,
      );
    },
  );

  it("shows what was signed on the page above once it is back, brings the next line and stamps once", async () => {
    const { screen, heard, set } = await shown(open);
    await using _ = screen;

    const german = screen.getByRole("button", {
      name: "Unterschrift der Lehrkraft für Deutsch, Di, 8.12.",
    });

    const pencil = screen.getByRole("button", {
      name: "Unterschreiben lassen: Lehrkraft für Deutsch",
    });

    await expect.element(pencil).toBeVisible();
    set({ slip: one, visible: false });
    await expect.element(pencil).toBeVisible();
    expect(german.query()).toBeNull();

    set({ slip: one, visible: true });
    await expect.element(german).toBeVisible();
    expect(heard).toEqual(["reveals Mathematik"]);

    set({ slip: one, visible: false });
    set({ slip: all, visible: true });
    await expect.element(screen.getByText("entschuldigt")).toBeVisible();
    // Where the stamp falls comes into view first.
    await settled(() => heard).toEqual(["reveals Mathematik", "reveals ", "stamp"]);
  });

  it("has its stamp without a landing when it was excused before", async () => {
    const { screen, heard, set } = await shown(all);
    await using _ = screen;
    await expect.element(screen.getByText("entschuldigt")).toBeVisible();

    // Removed and given again, the stamp falls.
    set({ slip: one, visible: true });
    await expect.element(screen.getByText("entschuldigt")).not.toBeInTheDocument();
    expect(heard).toEqual([]);
    set({ slip: all, visible: true });
    await settled(() => heard).toEqual(["reveals ", "stamp"]);
  });

  it.each([
    { where: "falls once the page shows again", landed: 0, hears: ["reveals ", "stamp"] },
    { where: "lies there after it landed on that tab", landed: 1, hears: [] },
  ])(
    "never lands unseen: a stamp that a change of tabs came before $where",
    async ({ landed, hears }) => {
      const { screen, heard, set } = await shown(one);
      await using _ = screen;
      await expect.element(screen.getByText("Mathematik")).toBeVisible();
      using _clock = fakeTimers();

      set({ slip: all, visible: true });
      set({ slip: all, visible: false });
      pass(5000);
      expect(heard).toEqual([]);

      set({ slip: all, visible: false, landed });
      set({ slip: all, visible: true, landed });
      pass(5000);
      expect(screen.getByText("entschuldigt").elements()).toHaveLength(1);
      expect(heard).toEqual(hears);
    },
  );

  it("takes nobody to a signature that is in, nor twice to the next, while pages change", async () => {
    const { screen, heard, set } = await shown(open);
    await using _ = screen;

    const pencil = (course: string) =>
      screen.getByRole("button", { name: `Unterschreiben lassen: Lehrkraft für ${course}` });

    await expect.element(pencil("Deutsch")).toBeVisible();
    using _clock = fakeTimers();

    // Back from the page Deutsch was signed on. For a moment the slip looks as it did before.
    set({ slip: one, visible: false });
    pass(5000);
    set({ slip: one, visible: true });
    press(pencil("Deutsch"));
    expect(heard).toEqual([]);

    press(pencil("Mathematik"));
    expect(heard).toEqual(["signs Teacher"]);

    set({ slip: one, visible: false });
    press(pencil("Mathematik"));
    expect(heard).toEqual(["signs Teacher"]);
  });

  it("offers nothing on a signature given again after the last one was removed", async () => {
    const { screen, set } = await shown(one);
    await using _ = screen;
    const remove = screen.getByRole("button", { name: "Unterschrift der Eltern entfernen" });
    const parents = screen.getByRole("button", { name: "Unterschrift der Eltern, Di, 8.12." });

    await parents.click();
    await expect.element(remove).toBeVisible();

    const signers = [signer("Deutsch", "Signed"), signer("Mathematik", "Missing")];

    set({ slip: slip([signer("parent", "Missing", { due: true }), ...signers]), visible: true });
    await expect.element(parents).not.toBeInTheDocument();

    set({
      slip: slip([signer("parent", "Signed", { drawn: signature(2) }), ...signers]),
      visible: true,
    });
    await expect.element(parents).toBeVisible();
    expect(remove.query()).toBeNull();
  });

  it("offers „Entfernen“ on every signature it holds, and both ways on one that has to be given again", async () => {
    const { screen, heard } = await shown(
      slip([
        signer("Mathematik", "Void"),
        signer("parent", "Signed"),
        signer("Deutsch", "Again", { due: true }),
      ]),
    );

    await using _ = screen;

    for (const name of ["Eltern", "Lehrkraft für Deutsch", "Lehrkraft für Mathematik"]) {
      await screen.getByRole("button", { name: `Unterschrift der ${name}, Di, 8.12.` }).click();
      await screen.getByRole("button", { name: `Unterschrift der ${name} entfernen` }).click();
    }

    await screen
      .getByRole("button", { name: "Unterschreiben lassen: Lehrkraft für Deutsch" })
      .click();

    // Each line comes into view as a whole, as its way to remove the signature can open below the edge.
    expect(heard).toEqual([
      expect.stringMatching(/^reveals Eltern.*Entfernen$/),
      "removes Eltern",
      expect.stringMatching(/^reveals Deutsch.*Entfernen$/),
      "removes Deutsch",
      expect.stringMatching(/^reveals Mathematik.*Entfernen$/),
      "removes Mathematik",
      "signs Teacher",
    ]);
    await expect.element(screen.getByText(/noch einmal, nach den Eltern\.$/)).toBeVisible();
    // Nobody needs it any more, so it stands last.
    await expect.element(screen.getByText("Diese Unterschrift zählt nicht mehr.")).toBeVisible();
  });
});

describe("the pages of an absence", () => {
  const id = "3f0c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";

  /** The absence as a pull brings it, with the parent's signature of `number`. Only Mathe has to follow. */
  const signedBy = (number: number): AccountEngineTesting.Pulled => {
    const { signedOn, ...drawn } = signature(number);

    return [
      "nb-lena",
      "Absence",
      id,
      {
        termId: "open",
        days: { start: "2026-12-07", end: "2026-12-07" },
        reason: "krank",
        courses: [{ courseId: "ma", lessons: ["2026-12-07"] }],
        parentSignature: { ...drawn, signedOn: CivilTime.format(signedOn) },
      },
    ];
  };

  /** Fehlzeiten with its pages, on a device that holds the absence. */
  const opened = Effect.fnUntraced(function* (accountId: string) {
    const engine = yield* AccountEngineTesting.offline(accountId, [
      ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
      [
        "demo",
        "Term",
        "open",
        { schoolYearId: "y", name: "Winter", dates: { start: "2026-08-01", end: "2027-01-31" } },
      ],
      ["demo", "Course", "ma", { name: "MA1", subjectId: "mathe" }],
      ["demo", "Subject", "mathe", { name: "Mathematik", shortName: "MA" }],
      signedBy(1),
    ]);

    yield* engine.result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
          secrets.set("root-key", new Uint8Array(32).fill(7)),
        ),
      ),
    );

    yield* engine.arrived;

    const screen = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(<Text>Übersicht</Text>, {
          routes: {
            _layout: () => (
              <RegistryContext.Provider value={engine.registry}>
                <View style={{ height: window.innerHeight }}>
                  <Stack screenOptions={{ headerShown: false }} />
                </View>
              </RegistryContext.Provider>
            ),
            "fehlzeiten/index": AbsencesScreen,
            "fehlzeiten/[id]/unterschriften": AbsenceSignaturesScreen,
            "fehlzeiten/[id]/unterschreiben": AbsenceSignScreen,
          },
        }),
      ),
    );

    yield* Effect.promise(() => expect.element(screen.getByText("Übersicht")).toBeVisible());

    return { ...engine, screen, save: screen.getByRole("button", { name: "Speichern" }) };
  });

  const teacher = Absence.Teacher.make({ courseId: Course.Id.make("ma") });

  it.effect("empties a teacher's drawing once the parent it was given under signed anew", () =>
    Effect.gen(function* () {
      const { screen, save, pulls } = yield* opened("slip-parent-anew");

      yield* Effect.promise(async () => {
        router.push(AbsencesRoutes.sign(id, teacher));
        await expect.element(save).toBeDisabled();
        await signsOn(screen);
        await expect.element(save).toBeEnabled();
      });

      yield* pulls([signedBy(2)]);
      yield* Effect.promise(() => expect.element(save).toBeDisabled());
    }).pipe(Effect.scoped),
  );

  it.effect("stamps the slip after its last signature, and not the list behind it as well", () =>
    Effect.gen(function* () {
      const { registry, screen, save } = yield* opened("slip-stamped-once");
      const landed = () => registry.get(AbsencesState.landed);

      yield* Effect.promise(async () => {
        router.push(AbsencesRoutes.list);
        await expect.element(screen.getByRole("heading", { name: "Fehlzeiten" })).toBeVisible();
        router.push(AbsencesRoutes.signatures(id));
        await screen.getByRole("button", { name: /^Unterschreiben lassen: / }).click();
        await expect.element(save).toBeDisabled();
        await signsOn(screen);
        await save.click();
        await settled(landed).toBe(1);

        await screen.getByRole("button", { name: "Zurück" }).click();
        // A slip the list stamps goes there only after its stamp has landed.
        await expect.element(screen.getByRole("heading", { name: "Erledigt" })).toBeVisible();
        expect(landed()).toBe(1);
      });
    }).pipe(Effect.scoped),
  );
});
