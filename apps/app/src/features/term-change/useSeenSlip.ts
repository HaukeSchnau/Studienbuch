import { useAtom, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useIsFocused } from "expo-router";
import { useEffect } from "react";

import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { TermChangeState } from "./TermChangeState.ts";

/**
 * Notes the day this device first showed the slip that says what the app saves by itself
 * (`Onboarding.noted`). Only from that day on do its two school weeks run (`Onboarding.unanswered`).
 */
export function useSeenSlip(accountId: string, snapshot: Onboarding.Snapshot | undefined) {
  const [shown, note] = useAtom(TermChangeState.shown(accountId));
  const today = useAtomValue(DeviceStatus.today(accountId));
  const focused = useIsFocused();

  useEffect(() => {
    if (!focused || snapshot === undefined || !AsyncResult.isSuccess(shown)) return;

    const next = Option.flatMap(today, (day) => Onboarding.noted(snapshot, shown.value, day));

    if (Option.isSome(next)) note(next.value);
  }, [focused, note, shown, snapshot, today]);
}
