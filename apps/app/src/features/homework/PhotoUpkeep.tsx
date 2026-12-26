import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";

import { KeysState } from "../keys/KeysState.ts";
import { PhotosOffered } from "./PhotosOffered.ts";

/**
 * Renders nothing, and asks the server on every screen whether the account may add photos, so the
 * answer is there before a sheet opens. The root layout renders it once, behind the app lock.
 */
export function PhotoUpkeep() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <Asks accountId={accountId} />,
  });
}

function Asks({ accountId }: { readonly accountId: string }) {
  useAtomMount(PhotosOffered.offered(accountId));

  return null;
}
