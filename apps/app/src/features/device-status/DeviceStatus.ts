import { useAtom } from "@effect/atom-react";
import { CivilTime, Notebook, School } from "@stu/core";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Account } from "../account/Account.ts";
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { NotebookSchool } from "./NotebookSchool.ts";
import { Offline } from "./Offline.ts";
import { Logging } from "../../infra/telemetry/Logging.ts";

// What every screen of the account shows around its content: today at the school, whether the
// device holds the notebook's key, and whether it is offline with changes waiting.

export * as DeviceStatus from "./DeviceStatus.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

const everyMinute = Cron.make({ minutes: [], hours: [], days: [], months: [], weekdays: [] });

/**
 * The device's clock in epoch milliseconds: at once, then as each minute begins. At each of `returns`,
 * when the app comes back to the front, it starts over, because a phone that slept stopped the timer,
 * which would then miss the minutes by as much as was left of it.
 */
export const readings = <E, R>(returns: Stream.Stream<unknown, E, R>) =>
  returns.pipe(
    Stream.map(() => undefined),
    Stream.prepend([undefined]),
    Stream.switchMap(() =>
      Stream.concat(Stream.make(undefined), Schedule.cron(everyMinute).pipe(Stream.fromSchedule)),
    ),
    Stream.mapEffect(() => Clock.currentTimeMillis),
  );

const clock = Logging.runtime.atom(readings(AppLifecycle.returns));

const school = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), NotebookSchool.query)(),
);

/**
 * Now at the account's school (`School.now`), from the one clock every screen reads, again as each
 * minute begins, so "Noch 50 Minuten" counts down on the minute. `None` until the device has read
 * its clock and looked for the school's row; a device without one counts in the default zone.
 */
export const now = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<School.Now> => {
    const held = get(school(accountId));

    if (AsyncResult.isInitial(held)) return Option.none();

    const row = held.pipe(
      AsyncResult.value,
      Option.flatMap((value) => value.school),
      Option.getOrUndefined,
    );

    return Option.map(AsyncResult.value(get(clock)), (at) => School.now(row, at));
  }),
);

/**
 * Today at the account's school, from `now`. It changes only at the school's midnight, so "Bis
 * morgen" turns into "Heute fällig" then on a screen that stays open, and nothing else redraws.
 */
export const today = Atom.family((accountId: string) =>
  Atom.make((get) => Option.map(get(now(accountId)), (current) => current.date)).pipe(
    Atom.withEquality(
      Option.makeEquivalence<CivilTime.PlainDate>((a, b) => CivilTime.order(a, b) === 0),
    ),
  ),
);

/**
 * The day Studienbuch ends at the account's school (`NotebookSchool.Held`), `None` until the device
 * has looked for it and while the school hasn't given notice.
 */
export const endsOn = Atom.family((accountId: string) =>
  Atom.make((get) =>
    get(school(accountId)).pipe(
      AsyncResult.value,
      Option.flatMap((held) => held.endsOn),
    ),
  ),
);

const devices = Atom.runtime(AccountEngine.device);

/**
 * Whether the device can save the entries (`AccountState.canSave`), read again when the notebook
 * opens here or locks. `None` until it is read.
 */
export const canSave = Atom.family((accountId: string) =>
  devices
    .atom((get) => {
      get(KeysState.status(accountId));

      return AccountState.canSave(accountId);
    })
    .pipe(Atom.map(AsyncResult.value)),
);

export interface Status extends Offline.Shown {
  /** The server said that this device doesn't hold the notebook's key (`NotebookKeys.locked`). */
  readonly locked: boolean;
  /**
   * The device holds the notebook's key and its first rows have all arrived. Until then, and
   * while the server gives no answer about the key (`AccountNotice` says so), the
   * notebook's rows stay sealed or hold only its oldest, and a list would say there is no more, so
   * the screens show none.
   */
  readonly readable: boolean;
}

/** The engine's connection (`Offline.Engine`). */
const connection = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(
      Effect.map(SyncClient.Service, (sync) =>
        Stream.zipLatestAll(
          Offline.shown(
            sync.status.changes.pipe(Stream.map((status) => status.connection !== "online")),
          ),
          sync.status.changes.pipe(
            Stream.map((status) => status.waiting),
            Stream.changes,
          ),
          sync.status.changes.pipe(
            Stream.map((status) => Option.isSome(status.updateRequired)),
            Stream.changes,
          ),
        ).pipe(
          Stream.map(([offline, waiting, updateRequired]): Offline.Engine => ({
            offline,
            waiting,
            updateRequired,
          })),
        ),
      ),
    ),
  ),
);

const refresh = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(() => Effect.flatMap(SyncClient.Service, (sync) => sync.refresh)),
);

/**
 * Pull to refresh on the account's screens (`HeroScreen`'s `refresh`): a round with the server now,
 * spinning until it has ended. Offline it ends at once, and the offline chip says why.
 */
export const useRefresh = (accountId: string) => {
  const [result, run] = useAtom(refresh(accountId));

  return { refreshing: result.waiting, onRefresh: () => run() };
};

/**
 * The engine is fetching rows from the server right now. Until the last page came, a table may lack
 * what another already has.
 */
export const pulling = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(
      Effect.map(SyncClient.Service, (sync) =>
        sync.status.changes.pipe(
          Stream.map((status) => status.pulling),
          Stream.changes,
        ),
      ),
    ),
  ),
);

/** The spaces the account reads, as the device's last pull left them. */
export const spaces = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), SyncClient.spaces)(),
);

/**
 * The notebook's first rows are still arriving. Until the device has read its spaces it can't tell,
 * so it counts as arriving, as the key counts as missing until read.
 */
export const notebookArriving = (
  held: AsyncResult.AsyncResult<ReadonlyArray<typeof SyncClient.SyncedSpace.Type>, unknown>,
) =>
  AsyncResult.isInitial(held) ||
  Option.exists(AsyncResult.value(held), (spaces) =>
    spaces.some((space) => space.kind === Notebook.Space.name && space.arriving),
  );

// A boolean, so the screens that read `status` don't render again with every pull.
const arriving = Atom.family((accountId: string) =>
  Atom.make((get) => notebookArriving(get(spaces(accountId)))),
);

/**
 * The device has held all rows of the account's school once, so what it lacks of them, such as a
 * timetable, the server doesn't have either.
 */
export const schoolArrived = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.exists(AsyncResult.value(get(spaces(accountId))), (held) => {
      const schools = held.filter((space) => space.kind === School.Space.name);

      return schools.length > 0 && schools.every((space) => !space.arriving);
    }),
  ),
);

/**
 * The notebook's key and the connection of the account's device. Compared by value, so a count of
 * waiting changes that only shows offline doesn't redraw every screen with each save online.
 */
export const status = Atom.family((accountId: string) =>
  Atom.make((get): Status => {
    const key = get(KeysState.status(accountId));

    return {
      locked: NotebookKeys.locked(key),
      readable: Option.contains(NotebookKeys.unlocked(key), true) && !get(arriving(accountId)),
      ...Offline.read(
        AsyncResult.value(get(connection(accountId))),
        Account.access(get(AccountState.current)) === "ended",
      ),
    };
  }).pipe(Atom.withEquality(Equal.equals)),
);

/**
 * `Some` with the changes that wait while the server needs a newer app, for the signed-in account.
 * The engine keeps this until the app starts again, so a newer build or update clears it then.
 */
export const updateRequired = Atom.make((get) =>
  get(AccountState.current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.flatMap(({ accountId }) => get(status(accountId)).updateRequired),
  ),
);
