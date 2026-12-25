import { RegistryContext } from "@effect/atom-react";
import { describe, expect, it } from "@effect/vitest";
import type { Crash } from "@stu/api/Crash";
import { Grade } from "@stu/core";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { type ErrorBoundaryProps, router } from "expo-router";
import { Text } from "react-native";

// oxlint-disable-next-line import/no-unassigned-import -- installs the catchers, as index.ts does
import "../../infra/crashes/catch-uncaught.ts";
import { CrashReports } from "../../infra/crashes/CrashReports.ts";
import { CrashSender } from "../../infra/crashes/CrashSender.ts";
import { CrashServerTesting } from "../../infra/crashes/CrashServerTesting.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { layer as openDatabase } from "../../infra/sqlite/database.ts";
import { render } from "../../infra/testing/render.tsx";
import { CrashedScreen } from "./CrashedScreen.tsx";
import { CrashReportsSection } from "./CrashReportsSection.tsx";

const decodeId = Schema.decodeUnknownEffect(Grade.Id);

const name = "Quendolin";
const planted = [name, "Amselreuter", "Mandelentzündung", "nb-17c3", "147258"];
const quoting = `${name} Amselreuter hat Mandelentzündung\n    at ${name} (nb-17c3.js:1:1)`;
const script = await CrashServerTesting.loaded("index");

/** An error that quotes a student wherever code can put text. */
const quotingError = (error: Error) =>
  Object.assign(error, {
    name,
    code: `ERR_${name.toUpperCase()}`,
    componentStack: `\n    at ${name}`,
    row: quoting,
  });

/* oxlint-disable schnau/no-throwing-errors -- the errors nobody handles are the tests' subject */
const fail = () => {
  throw quotingError(new Error(quoting, { cause: new Error(quoting) }));
};

/** A message whose lines look like frames of our script, with a student's number in them. */
const imitating = `x\n    at x (${script}:147258:963852)\nx@${script}:147258:963852`;

/** Ways code can get a student's name into an error at run time, by where it sits. */
const attempts = {
  "the message, name, code and cause": fail,
  "a computed function name": () => ({ [name]: () => fail() })[name]?.(),
  "a set function name": Object.defineProperty(() => fail(), "name", { value: name }),
  "a displayName": Object.assign(() => fail(), { displayName: name }),
  "a computed class name": () => {
    const classes = {
      [name]: class {
        value = fail();
      },
    };

    Reflect.construct(classes[name] ?? Object, []);
  },
  "a name on the prototype": () => {
    throw Object.create(quotingError(new Error(quoting)));
  },
  "a dotted name on the prototype": () => {
    throw Object.create(Object.assign(new Error("x"), { name: `${name}.Amselreuter` }));
  },
  "a message that imitates frames": () => {
    throw new Error(imitating);
  },
  "a stack of nothing but the message": () => {
    throw Object.assign(new Error(imitating), { stack: imitating });
  },
  "a stack written by hand": () => {
    throw Object.assign(new Error(quoting), {
      stack: `${name}@${script}:1:1\n${name}@${script.replace("index", name)}:2:2\n${quoting}`,
    });
  },
  "a value that is no error": () => {
    throw { _tag: name, name, message: quoting, stack: quoting };
  },
} satisfies Readonly<Record<string, () => void>>;

/** An error whose own getter fails with a quote, while the report is made. */
const failing = Object.defineProperties(new Error(quoting), {
  stack: { get: fail },
  cause: { get: fail },
});
/* oxlint-enable schnau/no-throwing-errors */

/** Ends once the page has seen `count` errors and rejections. */
const seen = (count: number) =>
  Effect.callback<void>((resume) => {
    let left = count;

    const one = () => {
      left -= 1;

      if (left === 0) resume(Effect.void);
    };

    window.addEventListener("error", one);
    window.addEventListener("unhandledrejection", one);
  });

const { device } = CrashReports;

/** An empty queue in storage, as after a private sign-in on a new device. */
const startAfresh = () => {
  device.hold("kept");
  device.turn(false);
  device.turn(true);
};

/** Sends what waits and answers it, with every text it could have left the device in. */
const sent = (shown: string | null) =>
  Effect.gen(function* () {
    const stored = Formatter.formatJson(Object.entries(localStorage));
    const taken: Array<Crash.Payload> = [];
    const requests: Array<string> = [];

    const server = CrashServerTesting.answering((payload) =>
      Effect.sync(() => {
        taken.push(payload);
      }),
    );

    yield* device
      .send(CrashSender.deliver)
      .pipe(Effect.provide(CrashServerTesting.connected(server, requests)));

    const everything = [stored, shown ?? "", ...requests, Formatter.formatJson(taken)];

    return {
      reports: taken.flatMap(({ reports }) => reports),
      leaks: planted.filter((word) =>
        everything.some((text) => text.toLowerCase().includes(word.toLowerCase())),
      ),
      request: requests[0],
      left: device.state().waiting,
    };
  });

const clean = {
  leaks: [],
  // Nothing of the page's address, the site's cookies or a trace.
  request: Formatter.formatJson([
    [["content-type", "application/x-ndjson"]],
    "omit",
    "no-referrer",
  ]),
  left: [],
};

describe("A crash report", () => {
  it.effect("quotes nothing of what the app's code, its schemas or its database threw", () =>
    Effect.gen(function* () {
      startAfresh();

      // A schema's refusal of a decrypted row.
      const refusal = yield* Effect.flip(decodeId(quoting));

      // The database worker's answer, which quotes the statement.
      const database = yield* SqlClient.SqlClient.use((sql) =>
        sql.unsafe(`select ${name} from Amselreuter`),
      ).pipe(
        Effect.flip,
        Effect.provide(
          openDatabase({ device: "crashes", name: "planted", memory: true }).pipe(
            Layer.provide(MemoryKeychain.layer()),
          ),
        ),
      );

      const all = yield* Effect.forkChild(seen(Object.keys(attempts).length * 2 + 3), {
        startImmediately: true,
      });

      for (const attempt of Object.values(attempts)) {
        window.setTimeout(attempt);
        void Promise.resolve().then(attempt);
      }

      for (const error of [refusal, database]) {
        // oxlint-disable-next-line schnau/no-throwing-errors -- the rejection nobody handles is the test's subject
        void Promise.reject(error);
      }

      // The worker itself fails: the page hears its message and the place, and no error.
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: `Uncaught Error: ${quoting}`,
          filename: script,
          lineno: 3,
          colno: 14,
        }),
      );

      yield* Fiber.join(all);
      device.caught("rejection", failing);

      const { reports, ...rest } = yield* sent(null);

      expect({
        ...rest,
        tags: new Set(reports.map(({ kind, tag }) => `${kind} ${tag}`)),
        worker: reports.some(({ frames }) => frames[0]?.line === 3 && frames[0].col === 14),
      }).toEqual({
        ...clean,
        tags: new Set([
          "js-error Error",
          "rejection Error",
          "rejection SchemaError",
          "rejection SqlError",
        ]),
        worker: true,
      });
    }),
  );

  it.effect("quotes nothing of the screen that failed, its address or the crash screen", () =>
    Effect.gen(function* () {
      startAfresh();

      const shown = yield* Effect.promise(async () => {
        const routes = { "noten/[courseId]": fail };
        const address = "/noten/nb-17c3?name=Quendolin#Amselreuter";

        {
          await using view = await render(<Text>Übersicht</Text>, {
            // The crash screen fails in turn, so React has nothing left to show.
            errorBoundary: fail,
            routes,
          });

          await expect.element(view.getByText("Übersicht")).toBeVisible();
          router.push(address);
          await expect.element(view.getByText("Übersicht")).not.toBeInTheDocument();
        }

        await using view = await render(<CrashReportsSection />, {
          errorBoundary: CrashedScreen,
          routes,
        });

        await expect.element(view.getByText("Absturzberichte senden")).toBeVisible();
        router.push(address);
        await expect.element(view.getByText("Hier ist etwas schiefgegangen.")).toBeVisible();
        await view.getByRole("button", { name: "Zur Übersicht" }).click();
        await expect.element(view.getByText("Fehler beim Anzeigen")).toBeVisible();

        return view.container.textContent;
      });

      const { reports, ...rest } = yield* sent(shown);

      expect({
        ...rest,
        reports: reports.map(({ kind, tag, route }) => [kind, tag, route]),
      }).toEqual({
        ...clean,
        reports: [
          ["js-error", "Error", undefined],
          ["render", "Error", "/noten/[courseId]"],
        ],
      });
    }),
  );
});

/** `CrashedScreen` on a registry of its own, which remembers no other test's crash. */
const crashedScreen = () => {
  const registry = AtomRegistry.make();

  return (props: ErrorBoundaryProps) => (
    <RegistryContext.Provider value={registry}>
      <CrashedScreen {...props} />
    </RegistryContext.Provider>
  );
};

describe("CrashedScreen", () => {
  it("offers a restart when the Übersicht fails too", async () => {
    await using view = await render(<Fails />, { errorBoundary: crashedScreen() });

    await view.getByRole("button", { name: "Zur Übersicht" }).click();
    await expect.element(view.getByRole("button", { name: "Neu starten" })).toBeVisible();
    await expect.element(view.getByText("Was du gespeichert hast")).not.toBeInTheDocument();
  });

  it("shows also when the error fails to be looked at", async () => {
    await using view = await render(<Fails with={failing} />, { errorBoundary: crashedScreen() });

    await expect.element(view.getByRole("button", { name: "Zur Übersicht" })).toBeVisible();
  });

  it("says that the storage failed when that is why a screen can't show", async () => {
    await using view = await render(<Fails with={locked} />, { errorBoundary: crashedScreen() });

    await expect.element(view.getByText(/nicht an seine Daten/u)).toBeVisible();
  });
});

const locked = Keychain.Unavailable.make({ operation: "get", cause: "locked" });

/** A screen that can't render. */
function Fails({ with: error = new Error(quoting) }: { readonly with?: Error }): null {
  // oxlint-disable-next-line schnau/no-throwing-errors -- the render that throws is the test's subject
  throw error;
}
