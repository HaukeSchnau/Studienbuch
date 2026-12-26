import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isDone, next, rest, taken, takes, type Hold } from "./holding.ts";

export interface HoldOptions {
  /** What holding or the question started is running, so neither starts again. */
  readonly busy: boolean;
  /**
   * Something else has to end first, such as a file being made of what the button deletes. Nothing
   * can be held or pressed, and the bar stays empty.
   */
  readonly waits: boolean;
  /**
   * Holding does nothing and every press asks. For a screen reader, which can pass a finger through
   * that rests after a double tap while nobody hears the bar.
   */
  readonly onlyAsks: boolean;
  /** A finger took hold of the button. */
  readonly onTake: () => void;
  /** It was held to the end. */
  readonly onHeld: () => void;
  /** Any other press. Nothing can be held until the question is answered. */
  readonly onAsk: () => Promise<void>;
}

/**
 * What `useHold` does with a touch on every platform: `take` as it goes down, `stop` for whatever ends
 * the hold, `lift` as the finger goes, and `press` for a press of any kind, by a finger, a key, a
 * screen reader, a switch or the voice.
 */
export function useHolding({ busy, waits, onlyAsks, onTake, onHeld, onAsk }: HoldOptions) {
  const [shown, setShown] = useState(rest);
  const hold = useRef(rest);
  const asking = useRef(false);
  // The touch under way was held to the end, so its release is no press.
  const spent = useRef(false);
  const moving = shown.down || shown.held > 0;

  const show = (now: Hold) => {
    hold.current = now;
    setShown(now);
  };

  const stop = () => {
    if (hold.current.down) show({ ...hold.current, down: false });
  };

  const watch = useEffectEvent((passed: number) => {
    show(next(hold.current, passed));

    if (!isDone(hold.current)) return;

    spent.current = true;
    stop();
    onHeld();
  });

  useEffect(() => {
    if (!moving) return;

    let last = performance.now();

    const tick = () => {
      const now = performance.now();

      frame = requestAnimationFrame(tick);
      watch(now - last);
      last = now;
    };

    let frame = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frame);
  }, [moving]);

  const take = () => {
    if (busy || waits || onlyAsks || asking.current) return;

    spent.current = false;
    show(taken);
    onTake();
  };

  /** Answers whether the release may still press: not after a whole hold. */
  const lift = () => {
    const fresh = !spent.current;

    // The release's own press comes in the same task or not at all.
    setTimeout(() => {
      spent.current = false;
    }, 0);

    stop();

    return fresh;
  };

  const press = () => {
    if (busy || waits || asking.current || spent.current) return;

    stop();
    asking.current = true;
    void onAsk().finally(() => {
      asking.current = false;
    });
  };

  // Something else began to run it, or it has to wait or may only ask from now on.
  const giveWay = useEffectEvent(stop);

  useEffect(() => {
    if (busy || waits || onlyAsks) giveWay();
  }, [busy, waits, onlyAsks]);

  return { part: busy ? 1 : shown.held / takes, holding: shown.down, take, stop, lift, press };
}
