import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";

import { useAfterStart } from "../../ui/useAfterStart.ts";
import { KeysState } from "../keys/KeysState.ts";
import { WaysInState } from "./WaysInState.ts";

/**
 * Names this device in the notebook while the account's tabs show (`WaysInState.naming`), once the first
 * page had its turn.
 */
export function DeviceNaming() {
  const after = useAfterStart();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => (after ? <Naming accountId={accountId} /> : null),
  });
}

function Naming({ accountId }: { readonly accountId: string }) {
  useAtomMount(WaysInState.naming(accountId));

  return null;
}
