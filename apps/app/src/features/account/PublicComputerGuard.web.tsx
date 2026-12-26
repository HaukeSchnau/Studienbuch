import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useSignOutOnLeave } from "../../infra/auth/sign-out-on-leave.ts";
import { LeaveWarning } from "../../infra/device/LeaveWarning.tsx";
import { TabOwner } from "../../infra/device/TabOwner.ts";
import { VirtualDevice } from "../../infra/device/VirtualDevice.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Account } from "./Account.ts";
import { AccountState } from "./AccountState.ts";

// A public computer's account lives only in this tab's memory (D44). Closing asks while changes wait,
// were refused or replaced a version, or a Notfallkarte waits, the only way back to a key this tab started. Another
// tab's "Hier verwenden" would reload this one and sign out unasked, so this tab stays the owner.

/** Guards an account the device holds in memory only. The root layout renders it for the run. */
export function PublicComputerGuard() {
  const held = useAtomValue(AccountState.current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.filter((signed) => signed.publicComputer),
  );

  return Option.match(held, {
    onNone: () => null,
    onSome: ({ accountId, token }) => <Guard accountId={accountId} token={token} />,
  });
}

const nothing: Account.OnlyHere = { count: 0, refusals: [], replaced: [], drafts: [] };

function Guard({
  accountId,
  token,
}: {
  readonly accountId: string;
  readonly token: Option.Option<Redacted.Redacted>;
}) {
  const onlyHere = AsyncResult.match(useAtomValue(AccountState.unsent(accountId)), {
    onInitial: () => nothing,
    onFailure: () => nothing,
    onSuccess: ({ value }): Account.OnlyHere => value,
  });

  const cardWaits = AsyncResult.value(useAtomValue(KeysState.pendingCard(accountId))).pipe(
    Option.flatten,
    Option.isSome,
  );

  TabOwner.useHold(VirtualDevice.current, Account.heldInAnotherTab(onlyHere));
  useSignOutOnLeave(token);

  const { count, refusals, replaced, drafts } = onlyHere;
  const cards = refusals.length + replaced.length;

  return <LeaveWarning active={count > 0 || cards > 0 || drafts.length > 0 || cardWaits} />;
}
