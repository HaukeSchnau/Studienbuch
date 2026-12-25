/**
 * docs/product/scenarios/attach-photo-to-task.md, every row. Device A is offline while the student
 * chooses the photo, and starts again before it finds the network. Device B gets only what left A.
 */
import { expect } from "playwright/test";
import { Device } from "../device/Device.ts";
import { Homework } from "../homework/Homework.ts";
import { PhotosTesting } from "../homework/PhotosTesting.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const entry: Homework.Entry = { course: "Mathematik", title: "Siehe Foto", description: "" };

RunSchool.test(
  "a photo is with its homework offline and on the other device, and says nothing of its place",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Ada");

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Ada");

    // The server names the accounts that may add photos, and A keeps its answer.
    const asked = await Homework.open(a);
    await expect(asked.getByRole("button", { name: "Foto", exact: true })).toBeVisible();
    await a.keyboard.press("Escape");
    await Device.goOffline(a);

    const form = await Homework.open(a);
    await form.getByRole("radio", { name: entry.course }).click();
    await PhotosTesting.choose(a, form);
    await expect(form.getByRole("button", { name: "Foto entfernen" })).toBeVisible();
    // The photo is the homework, so nobody has to type.
    await expect(Homework.line(form)).toHaveValue(entry.title);
    await Homework.pickDue(form);
    await Homework.save(form).click();
    await expect(form).toBeHidden();

    const relaunched = await Device.restartOffline(a);
    await Homework.rows(relaunched, entry).click();
    await PhotosTesting.print(relaunched).click();
    const viewer = relaunched.getByRole("dialog", { name: "Foto" });
    await expect(viewer.getByRole("img", { name: "Foto" })).toBeVisible();
    await relaunched.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(Homework.rows(b, entry)).toHaveCount(0);

    await relaunched.context().setOffline(false);
    await Homework.rows(b, entry).click();
    await expect(PhotosTesting.print(b)).toBeVisible();

    expect(await PhotosTesting.read(PhotosTesting.print(b))).toEqual({
      size: [1536, 2048],
      isJpeg: true,
      says: [],
    });

    // Removed on B, it goes from A too.
    await PhotosTesting.print(b).click();
    await b.getByRole("button", { name: "Foto entfernen" }).click();
    await b.getByRole("button", { name: "Entfernen", exact: true }).click();
    await expect(PhotosTesting.print(b)).toHaveCount(0);
    await expect(PhotosTesting.print(relaunched)).toHaveCount(0);

    await other.close();
  },
);
