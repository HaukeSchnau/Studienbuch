import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";

import { KeysState } from "./KeysState.ts";

/**
 * Renders nothing, and keeps the notebook's key in order on every screen while an account is signed
 * in (`KeysState.reconciled`, `KeysState.republish`, `KeysState.watched`). The root layout renders it once, behind the
 * app lock. A second mount would add a subscriber to the same atoms, not a second run.
 */
export function KeyUpkeep() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <Upkeep accountId={accountId} />,
  });
}

function Upkeep({ accountId }: { readonly accountId: string }) {
  useAtomMount(KeysState.reconciled(accountId));
  useAtomMount(KeysState.republish(accountId));
  useAtomMount(KeysState.watched(accountId));

  return null;
}
