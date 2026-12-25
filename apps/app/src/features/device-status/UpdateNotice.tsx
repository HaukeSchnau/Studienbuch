import { useAtom, useAtomValue } from "@effect/atom-react";
import { Link } from "@stu/ui/Link";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";

import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { Banner } from "../../ui/Banner.tsx";
import { AccountState } from "../account/AccountState.ts";
import { DeviceStatus } from "./DeviceStatus.ts";
import { Offline } from "./Offline.ts";
import { UpdateAction } from "./UpdateAction.ts";

/**
 * Says above the signed-in tabs that the server needs a newer app (`DeviceStatus.updateRequired`),
 * with the way to one. Entries keep landing on the device and wait until then, unless it keeps them
 * in memory only (`Offline.Kept`).
 */
export function UpdateNotice({ children }: { readonly children: ReactNode }) {
  const required = useAtomValue(DeviceStatus.updateRequired);
  const [pressed, press] = useAtom(UpdateAction.press);

  const publicComputer = useAtomValue(AccountState.current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.exists((signed) => signed.publicComputer),
  );

  const storage = AsyncResult.value(useAtomValue(StoragePersistence.state(publicComputer)));

  const kept = publicComputer
    ? "public computer"
    : Option.contains(storage, "memory only")
      ? "private window"
      : "device";

  const notice = Option.map(required, ({ waiting }) => ({
    text: Offline.outdated(waiting, kept),
    action: <Link label={UpdateAction.label} busy={pressed.waiting} onPress={() => press()} />,
  }));

  return <Banner notice={Option.getOrUndefined(notice)}>{children}</Banner>;
}
