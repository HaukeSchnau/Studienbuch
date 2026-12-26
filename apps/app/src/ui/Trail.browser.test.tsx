import { expect, it, onTestFinished } from "@effect/vitest";
import { Press } from "@stu/ui/Press";
import { Rider, Trail } from "@stu/ui/Trail";
import { crowd, phone } from "@stu/ui/wave";
import { StyleSheet, View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";

// @stu/ui has no browser runner, so its Trail is tested here as the Übersicht uses it: lessons to
// tap, under a finger that may also drag along them.

const stops = [60, 160, 260];

/** Three lessons on a wave 320 wide, with a break of 20 between two, and the marker on the first. */
function Day({ seen, hovers }: { readonly seen: Array<string>; readonly hovers?: boolean }) {
  return (
    <Trail
      swell={phone}
      hovers={hovers}
      width={320}
      height={150}
      rest={60}
      from={0}
      to={320}
      ends={[100, 120, 200, 220, 320]}
      stops={stops}
      onTake={(part) => seen.push(`taken in ${String(part)}`)}
      onPart={(part) => seen.push(part === undefined ? "back" : `part ${String(part)}`)}
      label="Der Tag"
      value="Jetzt"
      part={0}
    >
      {stops.map((x) => (
        <Press
          key={x}
          accessibilityRole="button"
          accessibilityLabel={`Stunde ${String(x)}`}
          onPress={() => seen.push(`open ${String(x)}`)}
          style={[styles.lesson, { left: x - 40 }]}
        >
          <Rider x={x} crowd={crowd(100, false)} delay={0}>
            <View />
          </Rider>
        </Press>
      ))}
    </Trail>
  );
}

const styles = StyleSheet.create({
  lesson: { position: "absolute", top: 0, width: 80, height: 150 },
});

it("opens a lesson on a tap, and on a drag moves the marker and comes back", async () => {
  const seen: Array<string> = [];
  await using view = await render(<Day seen={seen} />);
  const first = view.getByRole("button", { name: "Stunde 60" });

  await userEvent.click(first);
  await expect.poll(() => seen).toEqual(["open 60"]);

  seen.length = 0;

  const box = first.element().getBoundingClientRect();
  const at = (x: number) => ({ x: box.left - 20 + x, y: box.top + 120 });

  await userEvent.pointer([
    { keys: "[MouseLeft>]", coords: at(60) },
    { coords: at(80) },
    { coords: at(110) },
    { coords: at(160) },
    { coords: at(170) },
    { coords: at(65) },
    { keys: "[/MouseLeft]", coords: at(65) },
  ]);

  expect(seen[0]).toBe("taken in 0");
  // Nothing opens, though the finger came up over the lesson it went down on, and the marker returns by itself.
  await expect.poll(() => seen.at(-1), { timeout: 3000 }).toBe("back");
  expect(seen.filter((each) => each.startsWith("open"))).toEqual([]);
  expect(seen).toContain("part 2");
});

it("keeps the marker under the pointer in a phone that a page zooms and tilts", async () => {
  const seen: Array<string> = [];

  await using view = await render(
    <div style={{ width: 320, zoom: 0.8, rotate: "-5deg" }}>
      <Day seen={seen} />
    </div>,
  );

  const middle = (role: "button" | "slider", name: string) => {
    const { left, top, width, height } = view
      .getByRole(role, { name })
      .element()
      .getBoundingClientRect();

    return { x: left + width / 2, y: top + height / 2 };
  };

  await expect.element(view.getByRole("button", { name: "Stunde 60" })).toBeVisible();

  const from = middle("button", "Stunde 60");
  const to = middle("button", "Stunde 260");

  await userEvent.pointer([
    { keys: "[MouseLeft>]", coords: from },
    // The marker comes to the pointer over the first moves.
    ...Array.from({ length: 12 }, (_, index) => ({
      coords: {
        x: from.x + ((to.x - from.x) * (index + 1)) / 12,
        y: from.y + ((to.y - from.y) * (index + 1)) / 12,
      },
    })),
  ]);

  // The last lesson's part. In the page's points the pointer is still in the break before it.
  await expect.poll(() => seen.at(-1)).toBe("part 4");
  // Neither behind the pointer nor ahead of it, to within the tilt between the wave's line and the lesson's middle.
  expect(Math.abs(middle("slider", "Der Tag").x - to.x)).toBeLessThan(6);
  await userEvent.pointer({ keys: "[/MouseLeft]", coords: to });
});

it("goes from lesson to lesson with the arrow keys, and back once it loses the focus", async () => {
  const seen: Array<string> = [];
  await using view = await render(<Day seen={seen} />);
  const marker = view.getByRole("slider", { name: "Der Tag" });

  await expect.element(marker).toBeVisible();
  await userEvent.tab();
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => seen).toEqual(["part 2"]);
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.poll(() => seen).toEqual(["part 2", "part 0"]);
  await userEvent.tab();
  await expect.poll(() => seen).toEqual(["part 2", "part 0", "back"]);
});

it("goes back to now when a click takes the focus from the marker", async () => {
  const seen: Array<string> = [];
  await using view = await render(<Day seen={seen} />);

  await expect.element(view.getByRole("slider", { name: "Der Tag" })).toBeVisible();
  await userEvent.tab();
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => seen).toEqual(["part 2"]);
  await userEvent.click(view.getByRole("button", { name: "Stunde 260" }));
  await expect.poll(() => seen).toEqual(["part 2", "back", "open 260"]);
});

it("follows the mouse on a wide page while it moves, and goes back as it leaves", async () => {
  const seen: Array<string> = [];

  await using view = await render(
    <View>
      <Day seen={seen} hovers />
      <View role="button" aria-label="Darunter" style={{ height: 40 }} />
    </View>,
  );

  const marker = view.getByRole("slider", { name: "Der Tag" });
  const last = view.getByRole("button", { name: "Stunde 260" });

  await expect.element(last).toBeVisible();

  // Firefox now and then says that a mouse at rest left the page (a `pointerout` to no element), and
  // the marker then rightly goes back. Here the mouse never leaves the page, so nobody hears that.
  const stays = new AbortController();
  onTestFinished(() => stays.abort());

  window.addEventListener(
    "pointerout",
    (event) => {
      if (event.relatedTarget === null) event.stopImmediatePropagation();
    },
    { capture: true, signal: stays.signal },
  );

  const left: Array<string> = [];

  marker.element().parentElement?.addEventListener("pointerleave", ({ relatedTarget: to }) => {
    if (to instanceof Element) left.push(to.outerHTML.slice(0, 80));
  });

  await userEvent.hover(last);
  await expect.poll(() => seen).toEqual(["part 4"]);

  const middle = (element: Element) => {
    const { left, width } = element.getBoundingClientRect();

    return left + width / 2;
  };

  await expect
    .poll(() => ({
      left,
      there: Math.abs(middle(marker.element()) - middle(last.element())) < 0.5,
    }))
    .toEqual({ left: [], there: true });

  // A mouse that Firefox counts as gone is back once it moves.
  await userEvent.hover(last);
  await userEvent.hover(view.getByRole("button", { name: "Darunter" }));
  await expect.poll(() => seen).toEqual(["part 4", "back"]);
});
