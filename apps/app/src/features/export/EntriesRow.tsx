import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";

import { download } from "../../infra/device/download.ts";
import { SettingsRow } from "../../ui/SettingsRow.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { AccountState } from "../account/AccountState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { EntriesNotes } from "./EntriesNotes.tsx";
import { EntriesState } from "./EntriesState.ts";

/**
 * "Einträge sichern" on Profil: grades, homework and absences as a PDF made on
 * the device. It reads them, and loads the writer, while it shows, so a press hands the file over
 * at once. A locked notebook opens first, and a public computer gets no file. "Konto löschen" has it
 * too, as "Einträge vorher sichern".
 */
export function EntriesRow({
  accountId,
  title = "Einträge sichern",
  noted = true,
}: {
  readonly accountId: string;
  readonly title?: string;
  /** Whether it says what the last press left to say. Beside a page with this row, that page does. */
  readonly noted?: boolean;
}) {
  const router = useRouter();
  const press = EntriesState.usePress(accountId);
  const status = useAtomValue(DeviceStatus.status(accountId));
  const keepsNothing = useAtomValue(AccountState.keepsNothing);
  // It would cut off a file begun now.
  const deleting = useAtomValue(AccountState.deleteAccount).waiting;

  const row = { art: WayArt.sheet, title };

  if (Option.isNone(download)) return null;

  // Unknown while it loads; a failure to tell counts as a public computer.
  if (AsyncResult.isFailure(keepsNothing) || AsyncResult.getOrElse(keepsNothing, () => false)) {
    return (
      <SettingsRow
        {...row}
        detail="Auf einem öffentlichen Computer speichert Studienbuch keine Dateien"
        disabled
      />
    );
  }

  if (status.locked) {
    return (
      <SettingsRow
        {...row}
        detail="Entsperre zuerst dein Notizbuch"
        onPress={() => router.push("/notizbuch-entsperren")}
      />
    );
  }

  if (press._tag === "Reload") {
    return <SettingsRow {...row} detail={EntriesState.reloads} onPress={press.run} />;
  }

  const usable = !deleting && status.readable && AsyncResult.isSuccess(keepsNothing);
  const ready = usable && press._tag === "Save";

  return (
    <>
      <SettingsRow
        {...row}
        detail="Noten, Hausaufgaben und Fehlzeiten als PDF"
        pending={!ready}
        {...(ready ? { onPress: press.run } : { disabled: true as const })}
      />
      {noted ? <EntriesNotes accountId={accountId} disabled={!usable} /> : null}
    </>
  );
}
