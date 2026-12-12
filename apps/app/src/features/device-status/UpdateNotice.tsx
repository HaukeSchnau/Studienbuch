import { useAtom, useAtomValue } from "@effect/atom-react";
import { Link } from "@stu/ui/Link";
import * as Option from "effect/Option";
import type { ReactNode } from "react";

import { Banner } from "../../ui/Banner.tsx";
import { DeviceStatus } from "./DeviceStatus.ts";
import { Offline } from "./Offline.ts";
import { UpdateAction } from "./UpdateAction.ts";

/**
 * Says above the signed-in tabs that the server needs a newer app (`DeviceStatus.updateRequired`),
 * with the way to one. Entries keep landing on the device and wait until then.
 */
export function UpdateNotice({ children }: { readonly children: ReactNode }) {
  const required = useAtomValue(DeviceStatus.updateRequired);
  const [pressed, press] = useAtom(UpdateAction.press);

  const notice = Option.map(required, ({ waiting }) => ({
    text: `Diese Version kann nicht mehr abgleichen. ${waits(waiting)} auf diesem Gerät und ${waiting === 1 ? "kommt" : "kommen"} an, sobald du die App aktualisierst.`,
    action: <Link label={UpdateAction.label} busy={pressed.waiting} onPress={() => press()} />,
  }));

  return <Banner notice={Option.getOrUndefined(notice)}>{children}</Banner>;
}

const waits = (waiting: number) =>
  waiting === 0 ? "Deine Einträge bleiben" : Offline.waitingText(waiting);
