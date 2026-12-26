import { useAtom, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

import { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { SettingsSwitch } from "../../ui/SettingsRow.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { AppLockState } from "./AppLockState.ts";

const asks: Record<Exclude<DeviceOwner.Method, "none" | "unsupported">, string> = {
  "face-id": "Fragt beim Öffnen nach Face ID",
  "touch-id": "Fragt beim Öffnen nach Touch ID",
  biometrics: "Fragt beim Öffnen nach Fingerabdruck oder Gesicht",
  code: "Fragt beim Öffnen nach deiner Displaysperre",
};

const refused: Record<Exclude<DeviceOwner.Refused["reason"], "cancelled">, string> = {
  "no-lock": "Richte zuerst eine Displaysperre auf diesem Gerät ein",
  lockout: "Zu viele Versuche. Entsperre zuerst dein Gerät",
  failed: "Hat nicht geklappt. Versuch es noch mal",
};

const isRefusal = Schema.is(DeviceOwner.Refused);

/**
 * "App-Sperre" on Profil (D61): off until the student turns it on, on this device only. A device
 * without a screen lock shows why it can't, and a browser shows nothing (`platform.web.ts`).
 */
export function AppLockRow({ accountId }: { readonly accountId: string }) {
  const method = AsyncResult.value(useAtomValue(AppLockState.method));
  const on = AsyncResult.value(useAtomValue(AppLockState.on(accountId)));
  const [turned, turn] = useAtom(AppLockState.turn(accountId));

  if (Option.contains(method, "unsupported")) return null;

  const usable = Option.filter(method, (found) => found !== "none" && found !== "unsupported");

  const problem = Option.flatMap(AsyncResult.error(turned), (error) => {
    if (!isRefusal(error)) return Option.some(refused.failed);

    return error.reason === "cancelled" ? Option.none() : Option.some(refused[error.reason]);
  });

  const detail = Option.firstSomeOf([
    problem,
    Option.map(method, (found) =>
      found === "none" || found === "unsupported" ? refused["no-lock"] : asks[found],
    ),
  ]);

  return (
    <SettingsSwitch
      art={WayArt.lock}
      title="App-Sperre"
      detail={Option.getOrUndefined(detail)}
      value={Option.getOrElse(on, () => false)}
      disabled={Option.isNone(usable) || Option.isNone(on) || turned.waiting}
      onChange={(value) => turn(value)}
    />
  );
}
