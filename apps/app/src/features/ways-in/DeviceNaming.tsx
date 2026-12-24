import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";

import { KeysState } from "../keys/KeysState.ts";
import { WaysInState } from "./WaysInState.ts";

/** Names this device in the notebook while the account's tabs show (`WaysInState.naming`). */
export function DeviceNaming() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <Naming accountId={accountId} />,
  });
}

function Naming({ accountId }: { readonly accountId: string }) {
  useAtomMount(WaysInState.naming(accountId));

  return null;
}
