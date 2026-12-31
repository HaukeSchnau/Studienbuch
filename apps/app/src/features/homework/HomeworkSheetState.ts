import { CivilTime } from "@stu/core";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkState } from "./HomeworkState.ts";

// What the add and edit sheet shows, put together from homework, the timetable and the draft, so its
// screen only draws.

export * as HomeworkSheetState from "./HomeworkSheetState.ts";

/** The sheet: a homework's edit by its `id`, or a new one, given in the lesson of its params. */
export interface Key {
  readonly accountId: string;
  readonly id: string | undefined;
  readonly courseId: HomeworkInput.Params["courseId"];
  readonly givenOn: HomeworkInput.Params["givenOn"];
}

/**
 * The moment the sheet opened, for as long as it is open. A lesson that begins meanwhile would
 * otherwise change the order of the courses under the student's finger.
 */
const openedAt = Atom.family((accountId: string) =>
  Atom.make((get) => get.once(DeviceStatus.now(accountId))),
);

/** What the sheet offers. `None` until the device has read the notebook and the timetable. */
export const offer = Atom.family(({ accountId, id, ...params }: Key) =>
  Atom.make((get): Option.Option<HomeworkInput.Offer> => {
    const screen = get(HomeworkState.screen(accountId));

    if (Option.isNone(screen) || Option.isNone(screen.value.reading)) return Option.none();

    const { today, reading } = screen.value;
    const timetable = get(TimetableState.thisWeek(accountId, today));

    if (AsyncResult.isInitial(timetable)) return Option.none();

    const current = reading.value.homework.find((each) => each.id === id);
    const held = timetable.pipe(AsyncResult.value, Option.flatten);

    // A sheet left open past midnight stands before the new day's lessons.
    const opened = Option.filter(
      get(openedAt(accountId)),
      ({ date }) => CivilTime.order(date, today) === 0,
    );

    return Option.some(
      HomeworkInput.offer(
        HomeworkState.choices(reading.value, today, current?.courseId),
        Option.getOrUndefined(Option.map(held, ({ plan }) => plan)),
        Option.getOrElse(opened, () => ({ date: today, time: 0 })),
        params,
        current,
      ),
    );
  }),
);

/**
 * What the student touched in the sheet (`HomeworkState.draft`). It is written with how many photos the
 * draft then has. A new homework's draft is stored once something is written or a photo is there: a
 * course or day alone, picked and then left, would stand there the next time in place of what fits then.
 */
export const touched = Atom.family(({ accountId, id, ...params }: Key) => {
  const stored = HomeworkState.draft({ accountId, key: HomeworkInput.draftKey(id, params) });
  const picked = Atom.make<HomeworkInput.Draft>({});

  return Atom.writable(
    (get) => AsyncResult.map(get(stored), (draft) => ({ ...get(picked), ...draft })),
    (ctx, [draft, photos]: readonly [draft: HomeworkInput.Draft, photos: number]) => {
      const keep = id !== undefined || HomeworkInput.isWritten(draft, photos);

      ctx.set(picked, keep ? {} : draft);
      ctx.set(stored, keep ? draft : {});
    },
  );
});
