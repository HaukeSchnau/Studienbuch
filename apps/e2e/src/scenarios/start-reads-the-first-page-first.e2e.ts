import { devices, expect, type Page } from "playwright/test";
import { Device } from "../device/Device.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

// No contract in docs/product/scenarios: a student only feels this as waiting. The device's database
// answers one statement after the other, so what a start asks before its first page's rows delays them.

/**
 * How many statements each start may send before its content. A failure says a change made the start
 * ask more: what the first page doesn't show can wait for `useAfterStart`, and rows that several
 * features need belong in one read. Raise a number only when the first page itself shows more.
 */
const starts = [
  { path: "/app/", content: "Moin, Ida!", statements: 82 },
  // The Übersicht underneath a page opened by its address waits until that page is there.
  { path: "/app/fehlzeiten", content: "Offen", statements: 95 },
];

/** For a statement that only sometimes goes out before the page is painted. */
const room = 5;

declare global {
  interface Window {
    /** What this start sent to its database until its content showed. */
    statementsUntilContent?: number;
  }
}

/** Counts on every later load of `page`, until `content` shows. */
const countUntil = (page: Page, content: string) =>
  page.addInitScript((wanted) => {
    let statements = 0;

    window.Worker = new Proxy(window.Worker, {
      construct: (Real, [url, options]: ConstructorParameters<typeof Worker>) => {
        const worker = new Real(url, options);

        worker.postMessage = new Proxy(worker.postMessage.bind(worker), {
          apply: (post, _worker, [message, transfer = []]: [unknown, Transferable[]?]) => {
            // Effect's client numbers its statements. The key and the end of a database have none.
            if (Array.isArray(message) && Number.isInteger(message[0])) statements += 1;
            post(message, transfer);
          },
        });

        return worker;
      },
    });

    // What waits a second or more runs after the content on a phone, and must on a busy host too.
    window.setTimeout = new Proxy(window.setTimeout, {
      apply: (later, _window, [run, ms = 0]: Parameters<typeof window.setTimeout>) =>
        ms < 1000 ? later(run, ms) : 0,
    });

    // As the page builds it, since what is asked until the next frame no longer delays it.
    new MutationObserver((_changes, observer) => {
      const shown = [...document.querySelectorAll("*")].some(
        (each) =>
          each.childElementCount === 0 && each.textContent === wanted && each.checkVisibility(),
      );

      if (!shown) return;
      window.statementsUntilContent = statements;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  }, content);

RunSchool.test.use({ viewport: devices["iPhone 13"].viewport });

RunSchool.test("a start reads its first page before anything else", async ({ page, school }) => {
  await Student.signUp(page, school.code, "Ida");
  // Without network nothing arrives, so every run asks the same.
  await Device.goOffline(page);
  const device = page.context();
  // One tab at a time holds the device's database.
  await page.close();

  for (const { path, content, statements } of starts) {
    const started = await device.newPage();
    await countUntil(started, content);
    await started.goto(path);
    await expect(started.getByText(content, { exact: true }).first()).toBeVisible();
    await started.waitForFunction(() => window.statementsUntilContent !== undefined);
    const asked = await started.evaluate(() => window.statementsUntilContent);

    // Zero would mean that this no longer sees how the app talks to its database.
    expect.soft(asked).toBeGreaterThan(0);

    expect
      .soft(asked, `statements ${path} sent before its content`)
      .toBeLessThanOrEqual(statements + room);

    await started.close();
  }
});
