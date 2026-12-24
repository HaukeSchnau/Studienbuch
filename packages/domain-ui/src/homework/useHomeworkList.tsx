import { foldTime } from "@stu/ui/fold-time";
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
  readonly today: CivilTime.PlainDate;
  readonly scope: Lines.Scope;
  /** Marks a homework done, or opens it again. */
  readonly onToggle: (id: string, done: boolean) => void;
  readonly onFeel: Feel;
}

/** The view a moment is thrown from. */
export type From = RefObject<ComponentRef<typeof View> | null>;

/** How long a line stays after its homework is ticked, for the tick and a second thought. */
export const lingers = { done: 1150, reopened: 200 } as const;

/**
 * Homework's lines on the blue, with what happens when one is ticked: the haptic, the confetti, and
 * the line that stays a moment before it closes. Draw `layer` above the lines.
 */
export function useHomeworkList({ homework, today, scope, onToggle, onFeel }: HomeworkListInput) {
  const [state, setState] = useState(() => Lines.initial(scope));
  const { burst, layer } = useConfetti();
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  if (homework !== undefined && (state.homework !== homework || state.today !== today)) {
    setState(Lines.read(state, homework, today));
  }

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
    if (item.done) {
      onFeel("light");
    } else {
      onFeel("success");
      setState((now) => Lines.ticked(now, item.id));
      burst(from, { colors: [Tokens.subject[item.mark.slot].fill, ...paper] });
    }

    onToggle(item.id, !item.done);
  });

  const onAllDone = useStableCallback((from: From) => {
    onFeel("firm");
    burst(from, {
      colors: [...paper, Sticker.color.blueLight, Sticker.color.coral],
      count: 70,
      power: 1.25,
    });
  });

  const onPass = useStableCallback((past: boolean) => onFeel(past ? "firm" : "tick"));

  return { lines: state.shown, layer, onTick, onPass, onAllDone };
}

/** Milliseconds a line stays before it closes. */
export const stays = (key: string, motion: Lines.Shown["motion"]) =>
  motion !== "leaves" ? 0 : /^(done|Erledigt)/u.test(key) ? lingers.reopened : lingers.done;

const paper = [Sticker.color.yellow, Sticker.color.white, "#7BD672"];
