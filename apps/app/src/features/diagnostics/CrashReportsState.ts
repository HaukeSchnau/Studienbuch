import type { Crash } from "@stu/api/Crash";
import * as Predicate from "effect/Predicate";
import * as Atom from "effect/reactivity/Atom";

import { CrashReports } from "../../infra/crashes/CrashReports.ts";

export * as CrashReportsState from "./CrashReportsState.ts";

/** This device's crash reports, then each change. Writing turns them on or off. */
export const state = Atom.writable(
  (get) => {
    const { device } = CrashReports;

    get.addFinalizer(device.subscribe(() => get.setSelf(device.state())));

    return device.state();
  },
  (_, on: boolean) => CrashReports.device.turn(on),
);

type Shown = (report: Crash.Report) => string | number | undefined;

/** A name and the value of every field, so a new field can't leave the device unseen. */
const fields: Record<keyof Crash.Report, readonly [name: string, shown: Shown]> = {
  kind: ["Art", ({ kind }) => kind],
  tag: ["Fehler", ({ tag }) => tag],
  route: ["Ansicht", ({ route }) => route],
  release: [
    "Version",
    ({ release }) => Object.values(release).filter(Predicate.isNotUndefined).join(", "),
  ],
  platform: ["Gerät", ({ platform }) => platform],
  count: ["Anzahl", ({ count }) => count],
  hour: ["Zuerst", ({ hour }) => hour],
  frames: [
    "Stelle im Code",
    ({ frames }) =>
      frames.length === 0
        ? undefined
        : frames.map(({ file, line, col }) => `\n${file}:${line}:${col}`).join(""),
  ],
};

/** Everything `report` holds, as it is sent: a line per field, then one per place in the code. */
export const linesOf = (report: Crash.Report): ReadonlyArray<string> =>
  Object.values(fields).flatMap(([name, shown]) => {
    const value = shown(report);

    return value === undefined ? [] : [`${name}: ${value}`];
  });
