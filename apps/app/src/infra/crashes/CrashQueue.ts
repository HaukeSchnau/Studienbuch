import { Crash } from "@stu/api/Crash";
import * as Duration from "effect/Duration";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

// The reports a device holds until it sends them, as plain values. `CrashReports` keeps them.

export * as CrashQueue from "./CrashQueue.ts";

export const Queue = Schema.Struct({
  reports: Schema.Array(Crash.Report),
  /** When the last send began, in epoch milliseconds, or null before the first. */
  sentAt: Schema.NullOr(Schema.Int),
});

export type Queue = typeof Queue.Type;

export const empty: Queue = { reports: [], sentAt: null };

/** How long a device keeps a report, from the start of the first hour it counts. */
const keptFor = Duration.toMillis("7 days");

/** How long after a send the next one may begin. */
const sendEvery = Duration.toMillis("1 hour");

const isPayload = Schema.is(Crash.Payload);

/** Two reports of the same crash: the same error at the same place in the same release. */
const same = (a: Crash.Report, b: Crash.Report) => Equal.equals(crashOf(a), crashOf(b));

const crashOf = ({ kind, tag, frames, release }: Crash.Report) => ({
  kind,
  tag,
  frames: frames.slice(0, 5),
  // By field, because a stored release has no key for what it doesn't know.
  release: [release.version, release.revision, release.runtime, release.build],
});

/**
 * `queue` with `report`. A crash it holds already counts up. A new one joins while one send still
 * takes them all (`Crash.Payload`): one that comes back is caught again after the next send.
 */
export const add = (queue: Queue, report: Crash.Report): Queue => {
  const known = queue.reports.findIndex((held) => same(held, report));

  const reports =
    known === -1
      ? [...queue.reports, report]
      : queue.reports.map((held, index) =>
          index === known
            ? {
                ...held,
                count: held.count + report.count,
                hour: held.hour < report.hour ? held.hour : report.hour,
              }
            : held,
        );

  return isPayload({ reports }) ? { ...queue, reports } : queue;
};

/** `queue` with everything `other` holds, as when a tab learns that it may keep its reports. */
export const merge = (queue: Queue, other: Queue): Queue => ({
  ...other.reports.reduce(add, queue),
  sentAt: queue.sentAt ?? other.sentAt,
});

/** `queue` without the reports a device may no longer keep. One from a clock set back goes too. */
export const fresh = (queue: Queue, now: number): Queue => {
  const reports = queue.reports.filter(({ hour }) => {
    const age = now - Date.parse(`${hour}:00:00Z`);

    return age >= 0 && age < keptFor;
  });

  return reports.length === queue.reports.length ? queue : { ...queue, reports };
};

/** What a send at `now` takes: everything, or nothing within an hour of the last send. */
export const due = (queue: Queue, now: number): Crash.Payload | undefined => {
  const waits = queue.sentAt !== null && now >= queue.sentAt && now < queue.sentAt + sendEvery;

  return waits || queue.reports.length === 0 ? undefined : { reports: queue.reports };
};

/** `queue` once the server answered `sent`. What happened during the send stays for the next. */
export const without = (queue: Queue, sent: Crash.Payload): Queue => ({
  ...queue,
  reports: queue.reports.flatMap((held) => {
    const count = held.count - (sent.reports.find((report) => same(report, held))?.count ?? 0);

    return count > 0 ? [{ ...held, count }] : [];
  }),
});
