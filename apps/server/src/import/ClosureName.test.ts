import { assert, describe, it } from "@effect/vitest";
import { ClosureName } from "./ClosureName.ts";

describe("ClosureName", () => {
  // Invented closures, in the forms WebUntis sends.
  it.each([
    { sent: "Ferien4", start: "2031-10-13", end: "2031-10-25", named: "Herbstferien" },
    { sent: "Ferien5", start: "2031-12-20", end: "2032-01-06", named: "Weihnachtsferien" },
    { sent: "Ferien5", start: "2032-01-01", end: "2032-01-06", named: "Weihnachtsferien" },
    { sent: "Ferien6", start: "2032-01-30", end: "2032-02-03", named: "Halbjahresferien" },
    { sent: "Ferien7", start: "2032-03-19", end: "2032-04-03", named: "Osterferien" },
    { sent: "Ferien8", start: "2035-04-30", end: "2035-05-02", named: "Pfingstferien" },
    { sent: "Ferien8", start: "2032-05-14", end: "2032-05-18", named: "Pfingstferien" },
    { sent: "Ferien9", start: "2032-06-22", end: "2032-08-04", named: "Sommerferien" },
    { sent: "Ferien", start: "2032-07-15", end: "2032-08-25", named: "Sommerferien" },
    { sent: "Ferien 10", start: "2032-10-04", end: "2032-10-16", named: "Herbstferien" },
    { sent: "Weihnachtsferien", start: "2031-12-20", end: "2032-01-06", named: "Weihnachtsferien" },
    { sent: "Projektfahrt", start: "2032-09-06", end: "2032-09-08", named: "Projektfahrt" },
    { sent: "Buß- und Bettag", start: "2031-11-19", end: "2031-11-19", named: "Buß- und Bettag" },
    { sent: "1. Mai", start: "2032-05-01", end: "2032-05-01", named: "1. Mai" },
    { sent: "3.10.", start: "2031-10-03", end: "2031-10-03", named: "Unterrichtsfrei" },
    { sent: "Ferien2", start: "2032-05-07", end: "2032-05-07", named: "Unterrichtsfrei" },
    { sent: "", start: "2032-05-07", end: "2032-05-07", named: "Unterrichtsfrei" },
  ])("calls '$sent' from $start to $end $named", ({ sent, start, end, named }) => {
    assert.strictEqual(ClosureName.readable({ name: sent, start, end }, "DE-NI"), named);
  });

  it.each(["DE-XX", undefined])(
    "names no season in the state %s, whose holidays it lacks",
    (state) => {
      const winter = { name: "Ferien5", start: "2031-12-20", end: "2032-01-06" };

      assert.strictEqual(ClosureName.readable(winter, state), "Ferien");
    },
  );
});
