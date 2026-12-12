import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { System } from "@stu/api/System";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";

import { ServerOrigin } from "../../infra/api/ServerOrigin.ts";
import { useCopy } from "../../infra/device/clipboard.ts";
import { VirtualDevice } from "../../infra/device/VirtualDevice.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { BuildInfo } from "../../infra/updates/BuildInfo.ts";
import { Card } from "@stu/ui/Card";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Offline } from "../device-status/Offline.ts";
import { KeysState } from "../keys/KeysState.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { CryptoSelfTest } from "./CryptoSelfTest.ts";
import { DeviceStorage } from "./DeviceStorage.ts";
import { ServerInfo } from "./ServerInfo.ts";
import { StatusRow, type StatusRowProps } from "./StatusRow.tsx";

/**
 * "Diagnose", behind Profil: what runs on this device, and whether its server, crypto and storage
 * work. It names the device's account too, also once its session ended, as after a lock: a school
 * passes the id on with a request to delete the account.
 */
export function DiagnosticsScreen() {
  const server = useAtomValue(ServerInfo.info);
  const selfTest = useAtomValue(CryptoSelfTest.outcomes);
  const storage = useAtomValue(DeviceStorage.thisStart);
  const persistence = AsyncResult.value(useAtomValue(DeviceStorage.persistence));
  const lifecycle = AsyncResult.value(useAtomValue(AppLifecycle.state));
  const updateRequired = useAtomValue(DeviceStatus.updateRequired);
  const refreshServer = useAtomRefresh(ServerInfo.info);
  const refreshSelfTest = useAtomRefresh(CryptoSelfTest.outcomes);
  const account = KeysState.useAccountId();
  const { copied, copy } = useCopy();
  const router = useRouter();

  const refresh = () => {
    refreshServer();
    refreshSelfTest();
  };

  const serverRevision = AsyncResult.value(server).pipe(Option.map((info) => info.revision));

  return (
    <HeroScreen
      title="Diagnose"
      subtitle="Das läuft hier:"
      back="/profil"
      refresh={{ refreshing: server.waiting || selfTest.waiting, onRefresh: refresh }}
    >
      <Card>
        {/* First, so it shows without scrolling under the banner of a locked account. */}
        {Option.match(account, {
          onNone: () => null,
          onSome: (id) => (
            <StatusRow
              first
              label="Konto-ID"
              title={id}
              code
              detail={copied ? "Kopiert" : undefined}
              status="ok"
              accent={Tokens.subject.slate.fill}
              icon="copy"
              hint="Kopiert die Konto-ID"
              onPress={() => copy(id)}
            />
          ),
        })}
        <StatusRow first={Option.isNone(account)} {...appRow(serverRevision, updateRequired)} />
        <StatusRow
          {...serverRow(
            server,
            Option.map(lifecycle, (state) => state.online),
          )}
        />
        <StatusRow {...cryptoRow(selfTest)} onPress={() => router.push("/selbsttest")} />
        <StatusRow
          {...storageRow(storage, persistence, () => router.push("/notizbuch-schluessel"))}
        />
      </Card>
    </HeroScreen>
  );
}

type Row = Omit<StatusRowProps, "first">;

const short = (id: string) => id.slice(0, 7);

const revisionName = (revision: string) =>
  revision === "unreleased" ? "Arbeitskopie" : short(revision);

const environmentName: Record<System.Environment, string> = {
  development: "Entwicklung",
  preview: "Vorschau",
  beta: "Beta",
  production: "Produktion",
};

const joined = (...parts: ReadonlyArray<string | undefined>) =>
  parts.filter((part) => part !== undefined).join(" · ");

function appRow(
  serverRevision: Option.Option<string>,
  updateRequired: Option.Option<{ readonly waiting: number }>,
): Row {
  const accent = Tokens.subject.blue.fill;

  // The update banner says what to do. This row says it of the app that runs.
  const outdated = Option.map(updateRequired, ({ waiting }) =>
    joined(
      "Server verlangt eine neuere Version",
      waiting === 0 ? undefined : Offline.waitingText(waiting),
    ),
  );

  const status: Row["status"] = Option.isSome(outdated) ? "failed" : "ok";

  if (BuildInfo.servedByServer) {
    return {
      label: "App",
      title: "Im Browser",
      detail: joined(
        Option.getOrUndefined(Option.map(VirtualDevice.name, (name) => `Gerät ${name}`)),
        Option.getOrElse(outdated, () => "vom Server ausgeliefert"),
      ),
      status,
      accent,
    };
  }

  const versusServer =
    Option.isSome(BuildInfo.revision) && Option.isSome(serverRevision)
      ? BuildInfo.revision.value === serverRevision.value
        ? "wie der Server"
        : "anders als der Server"
      : undefined;

  return {
    label: "App",
    title: Option.match(BuildInfo.revision, { onNone: () => "Arbeitskopie", onSome: short }),
    detail: Option.match(BuildInfo.update, {
      onNone: () => joined("ohne Updates", versusServer, Option.getOrUndefined(outdated)),
      onSome: (update) =>
        joined(
          `Update ${short(update.id)}${update.embedded ? " (eingebaut)" : ""}`,
          Option.getOrUndefined(Option.map(update.runtimeVersion, (v) => `Laufzeit ${short(v)}`)),
          Option.getOrUndefined(update.channel),
          versusServer,
          Option.getOrUndefined(outdated),
        ),
    }),
    status,
    accent,
  };
}

function serverRow(
  server: AsyncResult.AsyncResult<System.Info, { readonly _tag: string }>,
  online: Option.Option<boolean>,
): Row {
  const accent = Tokens.subject.violet.fill;

  const host = joined(
    Option.getOrUndefined(ServerOrigin.host),
    Option.contains(online, false) ? "kein Netz" : undefined,
  );

  return AsyncResult.matchWithError(server, {
    onInitial: () => ({
      label: "Server",
      title: "Wird gefragt …",
      detail: host,
      status: "pending",
      accent,
    }),
    onError: (error) => ({
      label: "Server",
      title: "Nicht erreichbar",
      detail:
        error._tag === "ServerOrigin.NoServer" ? "Diesem Build fehlt die Server-Adresse" : host,
      status: "failed",
      accent,
    }),
    onDefect: () => ({
      label: "Server",
      title: "Antwort unlesbar",
      detail: host,
      status: "failed",
      accent,
    }),
    onSuccess: ({ value }) => ({
      label: "Server",
      title: revisionName(value.revision),
      detail: joined(
        environmentName[value.environment],
        Option.getOrUndefined(value.worktree),
        host,
      ),
      status: server.waiting ? "pending" : "ok",
      accent,
    }),
  });
}

function cryptoRow(selfTest: AsyncResult.AsyncResult<ReadonlyArray<CryptoSelfTest.Outcome>>): Row {
  const label = "Verschlüsselung";
  const accent = Tokens.subject.teal.fill;

  return Option.match(AsyncResult.value(selfTest), {
    onNone: () => ({ label, title: "Wird geprüft …", status: "pending", accent }),
    onSome: (outcomes) => {
      const passed = outcomes.filter((outcome) => outcome.status === "passed");
      const failed = outcomes.find((outcome) => outcome.status === "failed");
      const missing = outcomes.filter((outcome) => outcome.status === "unsupported");

      return {
        label,
        title: `${passed.length} von ${outcomes.length} bestanden`,
        detail:
          failed === undefined
            ? missing.length === 0
              ? "AES-GCM, HKDF, Ed25519, X-Wing und jedes Format"
              : `${missing.map((outcome) => outcome.name).join(", ")} fehlt hier`
            : `${failed.name}: ${failed.detail}`,
        status: selfTest.waiting ? "pending" : failed === undefined ? "ok" : "failed",
        accent,
      };
    },
  });
}

// The count of starts proves that the data survives a restart.
const opened = (starts: number) => `zum ${starts}. Mal geöffnet`;

function storageRow(
  storage: AsyncResult.AsyncResult<DeviceStorage.Report, { readonly _tag: string }>,
  persistence: Option.Option<StoragePersistence.State>,
  openKeys: () => void,
): Row {
  const label = "Speicher";
  const accent = Tokens.subject.amber.fill;

  return AsyncResult.matchWithError(storage, {
    onInitial: () => ({ label, title: "Wird geöffnet …", status: "pending", accent }),
    onError: (error) => ({
      label,
      title: "Nicht verfügbar",
      detail:
        error._tag === "Keychain.Unavailable"
          ? "Der Schlüssel im Schlüsselbund ist nicht lesbar"
          : "Die Datenbank lässt sich nicht öffnen",
      status: "failed",
      accent,
    }),
    onDefect: () => ({ label, title: "Nicht verfügbar", status: "failed", accent }),
    onSuccess: ({ value }) =>
      Option.match(value.cipher, {
        onNone: () => browserStorage(value, persistence, openKeys),
        onSome: (cipher) => ({
          label,
          title: "Verschlüsselt gespeichert",
          detail: joined(
            `SQLCipher ${cipher.version.split(" ")[0]} (${cipher.provider})`,
            Option.getOrUndefined(
              Option.map(value.excludedFromBackup, (excluded) =>
                excluded ? "nicht im iCloud-Backup" : "landet im iCloud-Backup",
              ),
            ),
            value.clearedAfterInstall === 0
              ? undefined
              : value.clearedAfterInstall === 1
                ? "1 Eintrag einer früheren Installation gelöscht"
                : `${value.clearedAfterInstall} Einträge einer früheren Installation gelöscht`,
            opened(value.starts),
          ),
          status: Option.getOrElse(value.excludedFromBackup, () => true) ? "ok" : "missing",
          accent,
        }),
      }),
  });
}

/**
 * A browser keeps the database unless it may delete it under pressure. Then what the server holds
 * comes back with a Notfallkarte, so the row leads to Notizbuch-Schlüssel.
 */
function browserStorage(
  value: DeviceStorage.Report,
  persistence: Option.Option<StoragePersistence.State>,
  openKeys: () => void,
): Row {
  const label = "Speicher";
  const accent = Tokens.subject.amber.fill;
  const onDisk = joined(`SQLite ${value.sqlite} im Browser`, opened(value.starts));

  return Option.match(persistence, {
    onNone: () => ({ label, title: "Wird geprüft …", status: "pending", accent }),
    onSome: (state): Row => {
      switch (state) {
        case "kept":
          return { label, title: "Bleibt gespeichert", detail: onDisk, status: "ok", accent };
        case "may be deleted":
          return {
            label,
            title: "Der Browser darf ihn löschen",
            detail: joined("Was übertragen ist, holst du mit einer Notfallkarte zurück", onDisk),
            status: "missing",
            onPress: openKeys,
            accent,
          };
        case "memory only":
          return {
            label,
            title: "Nur bis zum Schließen",
            detail: `SQLite ${value.sqlite} im Speicher des Tabs`,
            status: "ok",
            accent,
          };
      }
    },
  });
}
