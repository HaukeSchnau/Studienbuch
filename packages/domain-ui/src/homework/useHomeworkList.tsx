import { Springs } from "@stu/ui/Springs";
import { Sticker } from "@stu/ui/Sticker";
import { Tokens } from "@stu/ui/Tokens";
import { useConfetti } from "@stu/ui/useConfetti";
import { useStableCallback } from "@stu/ui/useStableCallback";
import type { CivilTime } from "@stu/core";
import { type ComponentRef, type RefObject, useEffect, useRef, useState } from "react";
import type { View } from "react-native";

import type { HomeworkItem } from "./HomeworkItem.ts";
import { Lines } from "./Lines.ts";

/** What the hand feels, by the app's haptics. */
export type Feel = (haptic: "tick" | "light" | "firm" | "success") => void;

export interface HomeworkListInput {
  /** The notebook's homework, `undefined` while the device still reads it. */
  readonly homework: ReadonlyArray<HomeworkItem.Source> | undefined;
  /** The student has entered homework before, also one that is deleted by now. */
  readonly ever?: boolean | undefined;
  readonly today: CivilTime.PlainDate;
  readonly scope: Lines.Scope;
  /** Marks a homework done, or opens it again. */
  readonly onToggle: (id: string, done: boolean) => void;
  readonly onFeel: Feel;
  /** Who looks at it. Absent on the landing page. */
  readonly seen?: Lines.Seen;
}

/** The view a moment is thrown from. */
export type From = RefObject<ComponentRef<typeof View> | null>;

/**
 * Ticking a homework's row, or taking the tick back: the haptic, and confetti in its subject's colour
 * from the box. Draw `layer` above the rows.
 */
export function useTicks({ onToggle, onFeel }: Pick<HomeworkListInput, "onToggle" | "onFeel">) {
  const { burst, layer } = useConfetti();

  const tick = useStableCallback((item: HomeworkItem.Item, from: From) => {
    if (item.done) {
      onFeel("light");
    } else {
      onFeel("success");
      burst(from, { colors: confetti(item) });
    }

    onToggle(item.id, !item.done);
  });

  return { tick, burst, layer };
}

/** How long a line stays after its homework is ticked, for the tick and a second thought. */
export const lingers = { done: 1150, reopened: 200 } as const;

/**
 * Homework's lines on the blue, with what happens when one is ticked: the haptic, the confetti, and
 * the line that stays a moment before it closes. Draw `layer` above the lines.
 */
export function useHomeworkList({
  homework,
  ever,
  today,
  scope,
  onToggle,
  onFeel,
  seen = { visible: true, reader: false },
}: HomeworkListInput) {
  const [state, setState] = useState(() => Lines.initial(scope, seen));
  const { tick, burst, layer } = useTicks({ onToggle, onFeel });
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const next = Lines.follow(state, homework, today, seen, ever);

  if (next !== state) setState(next);

  // One timer per line that moves. A line that turns back, as after an undo, loses its own.
  useEffect(() => {
    const running = timers.current;

    const moving = new Map<string, { readonly key: string; readonly takes: number }>(
      state.shown.flatMap(({ key, motion }) =>
        motion === "none"
          ? []
          : [[`${motion} ${key}`, { key, takes: foldTime + stays(key, motion) }]],
      ),
    );

    for (const [name, timer] of running) {
      if (moving.has(name)) continue;

      clearTimeout(timer);
      running.delete(name);
    }

    for (const [name, { key, takes }] of moving) {
      if (running.has(name)) continue;

      running.set(
        name,
        setTimeout(() => {
          running.delete(name);
          setState((now) => Lines.settled(now, key));
        }, takes),
      );
    }
  }, [state.shown]);

  useEffect(() => {
    const running = timers.current;

    return () => {
      for (const timer of running.values()) clearTimeout(timer);

      running.clear();
    };
  }, []);

  const onTick = useStableCallback((item: HomeworkItem.Item, from: From) => {
    setState((now) => Lines.tapped(now, item.id));
    tick(item, from);
  });

  const celebrate = useStableCallback(() => {
    onFeel("firm");
    burst(undefined, {
      colors: [...paper, Sticker.color.blueLight, Sticker.color.coral],
      count: 70,
      power: 1.25,
    });
  });

  const allDone = state.shown.some(
    ({ line, motion }) => line._tag === "AllDone" && line.mine && motion === "arrives",
  );

  useEffect(() => {
    if (allDone) celebrate();
  }, [allDone, celebrate]);

  const onPass = useStableCallback((past: boolean) => onFeel(past ? "firm" : "tick"));

  return { lines: state.shown, layer, onTick, onPass };
}

/** Milliseconds a line takes to close or open. */
const foldTime = Springs.takes("rowClose");

/** Milliseconds a line stays before it closes. */
export const stays = (key: string, motion: Lines.Shown["motion"]) =>
  motion !== "leaves" ? 0 : /^(done|Erledigt)/u.test(key) ? lingers.reopened : lingers.done;

/** The confetti of one homework: its subject's colour among the app's. */
export const confetti = ({ mark }: HomeworkItem.Item) => [Tokens.subject[mark.slot].fill, ...paper];

const paper = [Sticker.color.yellow, Sticker.color.white, "#7BD672"];
