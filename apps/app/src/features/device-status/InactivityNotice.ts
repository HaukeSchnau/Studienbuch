import { CivilTime, Inactivity } from "@stu/core";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { DeviceStatus } from "./DeviceStatus.ts";

export * as InactivityNotice from "./InactivityNotice.ts";

const spaces = Atom.family((accountId: string) =>
  SyncQuery.family(Atom.runtime(AccountEngine.app(accountId)), SyncClient.spaces)(),
);

/**
 * The deletion warning from the device's own last pull (D97 Q6, `Inactivity.notice`). It needs no
 * network, so a device offline for a year shows it, and it can't see another device's pulls, which
 * its words allow for. `None` while nothing is due, and on a device that never pulled.
 */
export const notice = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Inactivity.Notice> => {
    const lastPull = get(spaces(accountId)).pipe(
      AsyncResult.value,
      Option.flatMap((held) =>
        Arr.match(Arr.getSomes(held.map((space) => Option.fromNullishOr(space.syncedAt))), {
          onEmpty: () => Option.none<DateTime.Utc>(),
          onNonEmpty: (pulls) => Option.some(Arr.max(pulls, DateTime.Order)),
        }),
      ),
    );

    return Option.flatMap(Option.all([lastPull, get(DeviceStatus.now(accountId))]), ([pull, now]) =>
      Inactivity.notice(Inactivity.dateAt(DateTime.toEpochMillis(pull)), Inactivity.dateAt(now.at)),
    );
  }).pipe(
    Atom.withEquality(
      Option.makeEquivalence<Inactivity.Notice>(
        (a, b) =>
          a.passed === b.passed &&
          CivilTime.order(a.lastDay, b.lastDay) === 0 &&
          CivilTime.order(a.deletion, b.deletion) === 0,
      ),
    ),
  ),
);
