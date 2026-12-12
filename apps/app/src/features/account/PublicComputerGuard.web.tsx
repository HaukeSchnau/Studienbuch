import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { LeaveWarning } from "../../infra/device/LeaveWarning.tsx";
import { TabOwner } from "../../infra/device/TabOwner.ts";
import { VirtualDevice } from "../../infra/device/VirtualDevice.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Account } from "./Account.ts";
import { AccountState } from "./AccountState.ts";

// A public computer's account and its outbox live only in this tab's memory (D44). Closing the tab
// is how it signs out, so that asks only while changes or a Notfallkarte wait: a card the server
// doesn't hold yet is the only way back to a key this tab started. Another tab's "Hier verwenden"
// would reload this one and sign out unasked, so this tab stays the owner.

/** Guards an account the device holds in memory only. The root layout renders it for the run. */
export function PublicComputerGuard() {
  const held = useAtomValue(AccountState.current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.filter((signed) => signed.publicComputer),
  );

  return Option.match(held, {
    onNone: () => null,
    onSome: ({ accountId }) => <Guard accountId={accountId} />,
  });
}

function Guard({ accountId }: { readonly accountId: string }) {
  const unsent = AsyncResult.match(useAtomValue(AccountState.unsent(accountId)), {
    onInitial: () => 0,
    onFailure: () => 0,
    onSuccess: ({ value }) => value.count,
  });

  const cardWaits = AsyncResult.value(useAtomValue(KeysState.pendingCard(accountId))).pipe(
    Option.flatten,
    Option.isSome,
  );

  TabOwner.useHold(VirtualDevice.current, Account.heldInAnotherTab(unsent));

  return <LeaveWarning active={unsent > 0 || cardWaits} />;
}
