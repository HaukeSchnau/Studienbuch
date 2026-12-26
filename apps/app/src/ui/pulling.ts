// How a sheet of ours follows the finger and when it closes, for the web's sheets and for the one the
// phones draw themselves (RisenSheet.tsx).

/** It closes after this share of its height, counting this many seconds of the finger's speed. */
const closes = { after: 0.38, ahead: 0.12 };

/** Pulled up, it follows at an eighth: there is nothing above it. */
const upwards = 0.12;

/** How far the sheet moves for a finger that went `by` points down. */
export const pull = (by: number) => {
  "worklet";

  return by > 0 ? by : by * upwards;
};

/** Whether a sheet of `height` closes as the finger lets go after `by`, at `speed` points a second. */
export const lets = (by: number, speed: number, height: number) => {
  "worklet";

  return by + speed * closes.ahead > height * closes.after;
};
