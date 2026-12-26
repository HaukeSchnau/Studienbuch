import { useAtomMount } from "@effect/atom-react";
import * as Option from "effect/Option";
import { useIsFocused } from "expo-router";

import { SettingsRow, type SettingsRowProps } from "../../ui/SettingsRow.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { AccountState } from "./AccountState.ts";
import { Address } from "./Address.ts";
import { AddressState } from "./AddressState.ts";

/**
 * Profil's row for the account's email address, with the way to add, change or remove it
 * (`AddressScreen`). It asks the server each time Profil comes to the front, so an address another
 * device added or removed shows here.
 */
export function AddressRow({
  accountId,
  ...row
}: {
  readonly accountId: string;
  /** Opens `AddressScreen`. */
  readonly onPress: () => void;
} & Pick<SettingsRowProps, "chosen">) {
  const access = AccountState.useAccess();
  const standing = AddressState.useStanding(accountId);

  return (
    <>
      {useIsFocused() ? <ReadAddress /> : null}
      <SettingsRow
        art={WayArt.mail}
        title="E-Mail-Adresse"
        {...stateOf(standing, access === "ended")}
        {...row}
      />
    </>
  );
}

/** Asks for the address while it shows (`AddressState.reading`). */
export function ReadAddress() {
  useAtomMount(AddressState.reading);

  return null;
}

/** An ended session can't ask, online or not, so the row then leaves the reason to the screen. */
const stateOf = (
  { known, waiting }: Address.Standing,
  ended: boolean,
): Pick<SettingsRowProps, "detail" | "pending"> =>
  Option.isSome(waiting)
    ? { detail: "Wartet auf den Code" }
    : Address.Known.$match(known, {
        Unread: () => ({ detail: "Wird geprüft …", pending: true }),
        Unanswered: () =>
          ended ? {} : { detail: "Zeigt sich, sobald dieses Gerät den Server erreicht" },
        Missing: () => ({ detail: "Keine. Hilft, wenn du dich einmal nicht anmelden kannst" }),
        Confirmed: ({ email }) => ({ detail: email }),
      });
