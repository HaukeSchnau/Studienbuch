import { CivilTime } from "@stu/core";

// oxlint-disable-next-line studienbuch/no-literal-time-zone -- fixture: a zone written out in server code
export const zone = CivilTime.TimeZone.make("Europe/Berlin");

export const written = (at: Date) =>
  new Intl.DateTimeFormat("de-DE", {
    // oxlint-disable-next-line studienbuch/no-literal-time-zone -- fixture: a formatter's zone written out
    timeZone: "Europe/Berlin",
  }).format(at);
