import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Devices as Api } from "@stu/api/Devices";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Redirect } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { MethodRow } from "../keys/KeysUi.tsx";
import type { Devices } from "./Devices.ts";
import { DeviceServer } from "./DeviceServer.ts";
import { DevicesState } from "./DevicesState.ts";

/**
 * "Geräte", behind Profil: where the account is signed in, this device first, and "Gerät
 * entfernen" for any other, which needs a sign-in as fresh as "Konto löschen" does.
 */
export function DevicesScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <Redirect href="/" />,
    onSome: (accountId) => <DeviceList accountId={accountId} />,
  });
}

/** The device whose removal waits for a fresh sign-in, in this screen's memory only. */
export function useWaitingDevice() {
  return useState(Option.none<Devices.Shown>());
}

const isNotFresh = Schema.is(Api.NotFresh);
const isUnreachable = Schema.is(DeviceServer.Unreachable);
const isNotFound = Schema.is(Api.NotFound);
const isSignedOut = Schema.is(Api.SignedOut);
const isDemoAccount = Schema.is(Api.DemoAccount);

/** What a removal that failed says; a fresh sign-in shows its own step instead. */
const sentenceOf = (error: { readonly _tag: string }): Option.Option<string> =>
  isNotFresh(error)
    ? Option.none()
    : Option.some(
        isUnreachable(error)
          ? "Zum Entfernen braucht dein Gerät eine Verbindung zum Server. Versuch es noch einmal, wenn du online bist."
          : isNotFound(error)
            ? "Dieses Gerät ist schon abgemeldet."
            : isSignedOut(error)
              ? "Deine Anmeldung ist abgelaufen. Melde dich neu an, dann kannst du Geräte entfernen."
              : isDemoAccount(error)
                ? "Dieses Demo-Konto teilen sich alle Tester, darum lässt sich hier kein Gerät entfernen."
                : "Das hat nicht geklappt. Versuch es noch einmal.",
      );

function DeviceList({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();
  const confirm = useConfirm();
  const listed = useAtomValue(DevicesState.devices(accountId));
  const refresh = useAtomRefresh(DevicesState.listed(accountId));
  const locked = useAtomValue(DevicesState.locked(accountId));
  const [removal, remove] = useAtom(DevicesState.remove(accountId), { mode: "promiseExit" });
  const [waiting, setWaiting] = useWaitingDevice();

  const failed = AsyncResult.isFailure(removal)
    ? Cause.findErrorOption(removal.cause).pipe(Option.flatMap(sentenceOf))
    : Option.none<string>();

  const run = async (device: Devices.Shown) => {
    const exit = await remove(device.id);

    if (Exit.isFailure(exit) && Option.exists(Cause.findErrorOption(exit.cause), isNotFresh)) {
      setWaiting(Option.some(device));
    }
  };

  const ask = async (device: Devices.Shown) => {
    const answer = await confirm.ask({
      title: `${device.name} entfernen?`,
      paragraphs: [
        `${device.name}, angemeldet am ${device.signedIn}, wird abgemeldet und bekommt keine neuen Einträge mehr. Wenn es sich innerhalb von 13 Monaten wieder verbindet, löscht es alles, was darauf von deinem Konto liegt. Bis dahin schützt es seine Displaysperre.`,
        "Dein Notizbuch bekommt einen neuen Schlüssel. Deine Notfallkarten, Passkeys und anderen Geräte funktionieren weiter.",
        ...(locked
          ? [
              "Dein Notizbuch ist auf diesem Gerät gesperrt. Öffnet es bisher nur das Gerät, das du entfernst, brauchst du danach deinen Passkey oder deine Notfallkarte.",
            ]
          : []),
      ],
      proceed: "Entfernen",
    });

    if (answer === "proceed") await run(device);
  };

  return (
    <HeroScreen
      title="Geräte"
      subtitle="Hier ist dein Konto angemeldet."
      back="/profil"
      refresh={{ refreshing: listed.waiting, onRefresh: refresh }}
    >
      {AsyncResult.match(listed, {
        onInitial: () => null,
        onFailure: () => (
          <Card padded>
            <Text variant="subhead" style={{ color: color.danger }}>
              Deine Geräte zeigt nur der Server. Dafür braucht dein Gerät eine Verbindung.
            </Text>
            <Link label="Noch einmal" onPress={refresh} />
          </Card>
        ),
        onSuccess: ({ value }) => (
          <Card padded>
            <View>
              {value.map((device) => (
                <MethodRow
                  key={device.id}
                  glyph="device"
                  title={device.name}
                  detail={device.detail}
                  busy={removal.waiting}
                  {...(device.current ? {} : { onPress: () => void ask(device) })}
                />
              ))}
            </View>
          </Card>
        ),
      })}
      {Option.match(waiting, {
        onNone: () => null,
        onSome: (device) => (
          <ConfirmSignIn
            accountId={accountId}
            why="Bevor du ein Gerät entfernst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät deine anderen Geräte abmelden."
            onConfirmed={() => {
              setWaiting(Option.none());
              void run(device);
            }}
          />
        ),
      })}
      {Option.match(failed, {
        onNone: () => null,
        onSome: (text) => (
          <Text variant="subhead" style={{ color: color.danger }}>
            {text}
          </Text>
        ),
      })}
      {confirm.dialog}
    </HeroScreen>
  );
}
