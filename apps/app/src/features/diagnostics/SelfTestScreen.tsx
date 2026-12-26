import { useAtomValue } from "@effect/atom-react";
import { Theme } from "@stu/ui/Theme";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ActivityIndicator } from "react-native";

import { provider } from "../../infra/crypto/runtime.ts";
import { Text } from "@stu/ui/Text";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { SettingsGroup } from "../../ui/SettingsRow.tsx";
import { CryptoSelfTest } from "./CryptoSelfTest.ts";
import { SqliteSelfTest } from "./SqliteSelfTest.ts";
import { StatusRow, type Status } from "./StatusRow.tsx";

const milliseconds = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });

const statusOf: Record<CryptoSelfTest.Outcome["status"], Status> = {
  passed: "ok",
  failed: "failed",
  unsupported: "missing",
};

/** Every check of the crypto self-test, with what it proved and how long it took. */
export function SelfTestScreen() {
  const { color } = Theme.useTheme();
  const outcomes = AsyncResult.value(CryptoSelfTest.useOutcomes());
  const replay = useAtomValue(SqliteSelfTest.replay);
  const accountDatabase = useAtomValue(SqliteSelfTest.accountDatabase);

  return (
    <HeroScreen title="Verschlüsselung" back="/diagnose" bar={{}}>
      <Text style={{ color: color.inkSoft }}>
        Bei jedem Start rechnet Studienbuch Testwerte aus den Standards nach. So fällt auf, wenn die
        Verschlüsselung auf einem Gerät falsch rechnet.
      </Text>
      <Text variant="footnote" style={{ color: color.inkSoft }}>
        Implementierung: {provider}
      </Text>
      {Option.match(outcomes, {
        onNone: () => <ActivityIndicator accessibilityLabel="Lädt" color={color.inkSoft} />,
        onSome: (all) => (
          <SettingsGroup>
            {all.map((outcome, index) => (
              <StatusRow
                key={outcome.name}
                first={index === 0}
                label={`${milliseconds.format(Duration.toMillis(outcome.duration))} ms`}
                title={outcome.name}
                detail={outcome.detail}
                status={statusOf[outcome.status]}
              />
            ))}
          </SettingsGroup>
        ),
      })}
      <Text style={{ color: color.inkSoft }}>
        Die Datenbank dieses Geräts spielt die Fälle nach, in denen die Tests Gerät und Server
        vergleichen. Was hier anders endet, würde auf dem Gerät anders gespeichert als auf dem
        Server.
      </Text>
      <SettingsGroup>
        {AsyncResult.matchWithError(replay, {
          onInitial: () => (
            <StatusRow first label="SQLite" title="Spielt die Fälle nach …" status="pending" />
          ),
          onError: (error) => (
            <StatusRow
              first
              label="SQLite"
              title="Datenbank lässt sich nicht öffnen"
              detail={error._tag}
              status="failed"
            />
          ),
          onDefect: (defect) => (
            <StatusRow
              first
              label="SQLite"
              title="Nachspielen abgebrochen"
              detail={String(defect)}
              status="failed"
            />
          ),
          onSuccess: ({ value: [duration, results] }) => {
            const differing = results.filter((result) => !result.matches);
            const status: Status = differing.length === 0 ? "ok" : "failed";

            return [
              <StatusRow
                key="summary"
                first
                label={`${milliseconds.format(Duration.toMillis(duration))} ms`}
                title={`${results.length - differing.length} von ${results.length} Fällen wie in den Tests`}
                detail="Lesen, Schreiben und Ändern über den Tx des Geräts"
                status={status}
              />,
              ...differing.map((result) => (
                <StatusRow
                  key={result.name}
                  label="Anders als in den Tests"
                  title={result.name}
                  detail={result.actual}
                  status="failed"
                />
              )),
            ];
          },
        })}
        {AsyncResult.matchWithError(accountDatabase, {
          onInitial: () => (
            <StatusRow label="Kontodatenbank" title="Wird angelegt …" status="pending" />
          ),
          onError: (error) =>
            // An account's database is named after its server, so a build without one has no
            // account to sign in. The server row reports what's missing.
            error._tag === "ServerOrigin.NoServer" ? (
              <StatusRow
                label="Kontodatenbank"
                title="Übersprungen"
                detail="Ohne Server-Adresse meldet sich niemand an"
                status="missing"
              />
            ) : (
              <StatusRow
                label="Kontodatenbank"
                title="Nicht angelegt"
                detail={error._tag}
                status="failed"
              />
            ),
          onDefect: (defect) => (
            <StatusRow
              label="Kontodatenbank"
              title="Abgebrochen"
              detail={String(defect)}
              status="failed"
            />
          ),
          onSuccess: ({ value: [duration, count] }) => (
            <StatusRow
              label={`${milliseconds.format(Duration.toMillis(duration))} ms`}
              title={`${count} Tabellen, Sichten und Indizes`}
              detail="Angelegt wie bei der Anmeldung, gelöscht wie bei der Abmeldung"
              status="ok"
            />
          ),
        })}
      </SettingsGroup>
    </HeroScreen>
  );
}
