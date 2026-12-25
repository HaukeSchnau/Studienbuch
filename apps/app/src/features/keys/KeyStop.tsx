import { useAtomValue } from "@effect/atom-react";
import { Link } from "@stu/ui/Link";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";

import { Links } from "../../ui/Links.ts";
import { ProblemBox } from "../account/AccountForm.tsx";
import { Kept } from "../device-status/Kept.ts";
import { KeysState } from "./KeysState.ts";
import { KeyProblemBox } from "./KeysUi.tsx";
import type { NotebookKeys } from "./NotebookKeys.ts";

/** The mail to us from a device whose notebook we help with. */
export const help = Links.mail("Mein Notizbuch passt nicht zu meinem Konto");

/**
 * Why a step that needs the notebook's key stopped, with the way to what the student does first. After
 * a restore of the server that is the review of their devices, here or on another device.
 */
export function KeyStop({
  accountId,
  reason,
}: {
  readonly accountId: string;
  readonly reason: NotebookKeys.Reason;
}) {
  const router = useRouter();
  const entryWaits = AsyncResult.value(useAtomValue(KeysState.entryWaits(accountId)));
  const restoredTo = AsyncResult.value(useAtomValue(KeysState.restoredTo(accountId)));

  // The notice above the tabs says so by the same sign (`AccountNotice`).
  if (reason === "elsewhere" && Option.contains(entryWaits, true)) {
    return (
      <>
        <ProblemBox>{Kept.confirmElsewhere(Option.flatten(restoredTo))}</ProblemBox>
        <Link label="Hilfe holen" {...Links.press(help)} />
      </>
    );
  }

  return (
    <>
      <KeyProblemBox reason={Option.some(reason)} />
      {reason === "locked" ? (
        <Link label="Notizbuch entsperren" onPress={() => router.push("/notizbuch-entsperren")} />
      ) : null}
    </>
  );
}
