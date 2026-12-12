import { Tokens } from "@stu/ui/Tokens";

import { useCopy } from "../../infra/device/clipboard.ts";
import { StatusRow } from "./StatusRow.tsx";

const outcomeText = { copied: "Kopiert", failed: "Kopieren hat nicht geklappt" } as const;

/** Diagnose's Konto-ID, which a press copies, so a student can pass it on to the school. */
export function AccountIdRow({ id }: { readonly id: string }) {
  const { outcome, copy } = useCopy();

  return (
    <StatusRow
      first
      label="Konto-ID"
      title={id}
      code
      detail={outcome === undefined ? undefined : outcomeText[outcome]}
      live
      status="ok"
      accent={Tokens.subject.slate.fill}
      icon="copy"
      hint="Kopiert die Konto-ID"
      onPress={() => copy(id)}
    />
  );
}
