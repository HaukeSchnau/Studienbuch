import { assert, expect, it } from "@effect/vitest";

import { render } from "../testing/render.tsx";
import { LeaveWarning } from "./LeaveWarning.tsx";

const asksBeforeLeaving = () => {
  const leaving = new Event("beforeunload", { cancelable: true });

  window.dispatchEvent(leaving);

  return leaving.defaultPrevented;
};

// The card step and a public computer's unsent changes each ask while they last. One ending, such
// as the outbox draining while the card is still on screen, leaves the other asking.
it("keeps asking while another warning is still mounted", async () => {
  await using _card = await render(<LeaveWarning active />);
  const unsent = await render(<LeaveWarning active />);

  await expect.poll(asksBeforeLeaving).toBe(true);
  await unsent[Symbol.asyncDispose]();

  assert.isTrue(asksBeforeLeaving(), "while the card shows");
});
