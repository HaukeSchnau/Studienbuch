/** Photos on homework, as a student adds and looks at them in a browser. */
import { expect, type Locator, type Page } from "playwright/test";
import { JpegTesting } from "@stu/app/src/infra/photos/JpegTesting.ts";

export * as PhotosTesting from "./PhotosTesting.ts";

/** The invented photo: 2,400 by 3,200 pixels upright, stored on its side, with a position in its Exif. */
export const photo = {
  name: "Tafel.jpg",
  mimeType: "image/jpeg",
  buffer: Buffer.from(JpegTesting.photo(300, 400)),
};

/** Chooses `photo` where `at` offers it: in the form for a new homework, or on a homework's page. */
export const choose = async (page: Page, at: Page | Locator, button = "Foto") => {
  await at.getByRole("button", { name: button, exact: true }).click();
  await expect(at.getByText("Fotografiere nur deine Aufgaben, keine Personen.")).toBeVisible();
  const dialog = page.waitForEvent("filechooser");
  await at.getByRole("button", { name: "Foto auswählen" }).click();
  await (await dialog).setFiles(photo);
};

/** The print on the homework's page, which picks its photo up. */
export const print = (page: Page) => page.getByRole("button", { name: "Foto, groß ansehen" });

/** What the picture on `print` says of itself, read from the bytes the page draws. */
export const read = async (print: Locator) => {
  const address = (await print.locator("img").getAttribute("src")) ?? "";
  const bytes = Buffer.from(address.slice(address.indexOf(",") + 1), "base64");
  const text = bytes.toString("latin1");

  const size = await print.page().evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();

    return [image.naturalWidth, image.naturalHeight];
  }, address);

  return {
    size,
    isJpeg: bytes.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])),
    says: ["Exif", "xmpmeta", ...Object.values(JpegTesting.secrets)].filter((each) =>
      text.includes(each),
    ),
  };
};
