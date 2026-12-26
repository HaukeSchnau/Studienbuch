/// <reference lib="dom" />
import { expect, it } from "@effect/vitest";
import { EmailAddress } from "@stu/ui/EmailAddress";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { page } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";

const name = "neu-ida-marie.blumenthal@";
const domain = "gymnasium-am-see.example";
const address = `${name}${domain}`;

it("breaks a long address behind its @ alone, and is copied without a sign for the break", async () => {
  await page.viewport(320, 640);
  await render(
    <Text testID="sentence" style={{ marginHorizontal: Tokens.layout.margin }}>
      Ein Code an <EmailAddress address={address} variant="body" weight="bold" /> ging raus.
    </Text>,
  );

  await expect.element(page.getByText(domain, { exact: true })).toBeVisible();

  const boxes = [name, domain].map((part) =>
    page.getByText(part, { exact: true }).element().getBoundingClientRect(),
  );

  // Each part on one line, although both have hyphens.
  expect(boxes.map(({ height }) => height < 40)).toEqual([true, true]);
  expect(boxes[1]?.top).toBeGreaterThan(boxes[0]?.top ?? 0);

  getSelection()?.selectAllChildren(page.getByTestId("sentence").element());
  expect(getSelection()?.toString()).toBe(`Ein Code an ${address} ging raus.`);
});

it("keeps a name in view that is too long for a line even alone", async () => {
  await page.viewport(240, 640);
  await render(<EmailAddress address={address} variant="title2" weight="black" alone />);

  const part = page.getByText(name, { exact: true });

  await expect.element(part).toBeVisible();
  expect(part.element().getBoundingClientRect().right).toBeLessThanOrEqual(240);
});
