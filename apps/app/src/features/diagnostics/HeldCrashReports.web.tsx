import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect } from "react";

import { CrashReports } from "../../infra/crashes/CrashReports.ts";
import { publicComputer } from "../../infra/device/public-computer.ts";
import { AccountState } from "../account/AccountState.ts";

/**
 * Holds the crash reports as the signed-in account chose. Signed out they stay in memory, because
 * the next sign-in may choose "Öffentlicher Computer", and once it's ticked they count as its own.
 */
export function useHeldCrashReports() {
  const account = AsyncResult.value(useAtomValue(AccountState.current));
  const chosen = useAtomValue(publicComputer);

  const holding = Option.map(
    account,
    Option.match({
      onNone: (): CrashReports.Holding => (chosen ? "public" : "unknown"),
      onSome: (signed): CrashReports.Holding => (signed.publicComputer ? "public" : "kept"),
    }),
  ).pipe(Option.getOrUndefined);

  const accountId = account.pipe(
    Option.flatten,
    Option.map((signed) => signed.accountId),
    Option.getOrUndefined,
  );

  useEffect(() => {
    if (holding !== undefined) CrashReports.device.hold(holding, accountId);
  }, [holding, accountId]);
}

/** `useHeldCrashReports` for the root layout, inside the gate that lets one tab use the device. */
export function HeldCrashReports() {
  useHeldCrashReports();

  return null;
}
