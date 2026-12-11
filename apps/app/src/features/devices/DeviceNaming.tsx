import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";

import { KeysState } from "../keys/KeysState.ts";
import { DevicesState } from "./DevicesState.ts";

/** Names this device in the notebook while the account's tabs show (`DevicesState.naming`). */
export function DeviceNaming() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <Naming accountId={accountId} />,
  });
}

function Naming({ accountId }: { readonly accountId: string }) {
  useAtomMount(DevicesState.naming(accountId));

  return null;
}
