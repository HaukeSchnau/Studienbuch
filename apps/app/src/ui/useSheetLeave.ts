import { useStableCallback } from "@stu/ui/useStableCallback";

/**
 * How a fitted sheet goes: `leave` closes it, with the movement its platform gives it. The system moves
 * the phones' sheets, so here it closes at once (useSheetLeave.web.ts).
 */
export function useSheetLeave(onClose: () => void) {
  return { leaving: false, leave: useStableCallback(onClose) };
}
