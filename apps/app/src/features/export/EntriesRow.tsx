import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";

import { download } from "../../infra/device/download.ts";
import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { SettingsRow } from "../../ui/SettingsRow.tsx";
import { AccountState } from "../account/AccountState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { EntriesState } from "./EntriesState.ts";

const title = "Einträge sichern";

/**
 * "Einträge sichern" in Profil's Notizbuch group: grades, homework and absences as a PDF made on
 * the device. It reads them, and loads the writer, while it shows, so a press hands the file over
 * at once. A locked notebook opens first, and a public computer gets no file.
 */
export function EntriesRow({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const save = useAtomSet(EntriesState.save(accountId));
  const source = useAtomValue(EntriesState.source(accountId));
  const writer = useAtomValue(PdfFile.writer);
  const reload = useAtomRefresh(PdfFile.writer);
  const status = useAtomValue(DeviceStatus.status(accountId));
  const keepsNothing = useAtomValue(AccountState.keepsNothing);

  const row = { icon: "document", tint: "rust", seed: 5, title } as const;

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

  // A browser without the offline copy that opens Profil for the first time offline.
  if (AsyncResult.isFailure(writer)) {
    return (
      <SettingsRow
        {...row}
        detail="Lädt erst mit Verbindung. Tippe, um es nochmal zu versuchen"
        onPress={reload}
      />
    );
  }

  // A press hands the file over at once, because a browser may refuse a download that comes later.
  const ready =
    status.readable &&
    AsyncResult.isSuccess(keepsNothing) &&
    AsyncResult.isSuccess(source) &&
    Option.isSome(source.value) &&
    AsyncResult.isSuccess(writer);

  return (
    <SettingsRow
      {...row}
      detail="Noten, Hausaufgaben und Fehlzeiten als PDF"
      pending={!ready}
      {...(ready ? { onPress: () => save() } : { disabled: true as const })}
    />
  );
}
