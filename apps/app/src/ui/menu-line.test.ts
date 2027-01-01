import { assert, describe, it } from "@effect/vitest";
import { Tokens } from "@stu/ui/Tokens";

import { beside, columnEdge, room } from "./menu-line.ts";

/** An 11 inch iPad, upright and sideways. */
const upright = room(834, Tokens.layout.margin);
const sideways = room(1210, Tokens.layout.margin);

const chevron = 36;

/** From where the page's column starts upright, with the way back left of it. */
const column = room(834, columnEdge(834, Tokens.layout.contentMaxWidth));

describe("a title beside iPadOS's menu", () => {
  it.each([
    ["Noten", undefined, upright, "28"],
    ["Fehlzeiten", undefined, upright - chevron, "28"],
    ["Noten", undefined, column, "28"],
    ["Fehlzeiten", undefined, column, "25.3"],
    // This one starts further left.
    ["Hausaufgaben", undefined, column, "on the page"],
    // The Übersicht's greeting, which stands on the page's own wider margin.
    ["Moin, Hannah!", undefined, room(834, Tokens.layout.wideMargin), "24.1"],
    ["Hausaufgaben", undefined, upright - chevron, "21"],
    ["Verschlüsselung", undefined, upright - chevron, "on the page"],
    ["Hausaufgaben", undefined, sideways - chevron, "28"],
    ["21.–25. Dez.", "KW 52, A-\u2060Woche", upright, "22, 13 under"],
    ["21.–25. Dez.", "KW 52, A-\u2060Woche", sideways, "28, 16 beside"],
    ["Open-Source-Lizenzen", "1234 Pakete, auf denen die App aufbaut", upright, "on the page"],
  ])("%s, %s in %d points: %s", (title, subtitle, points, stands) => {
    const fitted = beside({ title, subtitle }, points);

    const under =
      fitted?.subtitle === undefined
        ? ""
        : `, ${String(fitted.subtitle.size)} ${fitted.subtitle.under ? "under" : "beside"}`;

    assert.strictEqual(
      fitted === undefined ? "on the page" : `${String(fitted.size)}${under}`,
      stands,
    );
  });
});
