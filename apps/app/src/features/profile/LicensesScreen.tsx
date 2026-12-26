import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { lazy, Suspense } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Links } from "../../ui/Links.ts";
import { SettingsGroup, SettingsRow } from "../../ui/SettingsRow.tsx";
import { Licenses } from "./Licenses.ts";

// The texts outweigh the list several times over, so the web loads them only for a licence's page.
// Offline, a browser without a service worker can't fetch them, so the page asks again until the
// network is back rather than failing.
const LicenseText = lazy(() =>
  Effect.runPromise(
    Effect.tryPromise(() => import("./LicenseText.tsx")).pipe(
      Effect.retry({ schedule: Schedule.spaced("3 seconds") }),
      Effect.map((module) => ({ default: module.LicenseText })),
    ),
  ),
);

const facts = (each: Licenses.Package) =>
  [...Option.toArray(each.version), ...Option.toArray(each.license)].join(" · ");

/**
 * "Open-Source-Lizenzen", behind "Über die App": every package and compiled-in library, as legacy
 * listed them, by the platforms they ship on.
 */
export function LicensesScreen() {
  const router = useRouter();

  return (
    <HeroScreen
      title="Open-Source-Lizenzen"
      subtitle={`${String(Licenses.all.length)} Pakete, auf denen die App aufbaut`}
      back="/ueber"
      bar={{}}
    >
      {Licenses.groups.map((group) => (
        <SettingsGroup key={group.title} title={group.title}>
          {group.packages.map((each, index) => (
            <SettingsRow
              key={each.key}
              first={index === 0}
              title={each.name}
              detail={facts(each)}
              onPress={() => router.push({ pathname: "/lizenz", params: { paket: each.key } })}
            />
          ))}
        </SettingsGroup>
      ))}
    </HeroScreen>
  );
}

/** One package's licence text, or where it lives when the package brings none. */
export function LicenseScreen() {
  const { paket } = useLocalSearchParams<{ paket?: string }>();

  return Option.match(Licenses.find(paket ?? ""), {
    onNone: () => <Redirect href="/lizenzen" />,
    onSome: (each) => <License each={each} />,
  });
}

function License({ each }: { readonly each: Licenses.Package }) {
  const { color } = Theme.useTheme();

  return (
    <HeroScreen title={each.name} subtitle={facts(each)} back="/lizenzen" bar={{}}>
      <View style={styles.license}>
        {Option.match(each.author, {
          onNone: () => null,
          onSome: (author) => (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              {author}
            </Text>
          ),
        })}
        {each.texts.length === 0 ? (
          <View style={styles.missing}>
            <Text variant="body">
              Das Paket bringt keinen eigenen Lizenztext mit. Er liegt in seinem Quellcode.
            </Text>
            {Option.match(each.source, {
              onNone: () => null,
              onSome: (source) => (
                <Press accessibilityRole="link" {...Links.press(source)}>
                  <Text variant="body" style={{ color: color.action }}>
                    {source}
                  </Text>
                </Press>
              ),
            })}
          </View>
        ) : (
          <Suspense
            fallback={
              <Text variant="body" style={{ color: color.inkSoft }}>
                Der Lizenztext lädt. Ohne Internet kommt er, sobald das Gerät wieder online ist.
              </Text>
            }
          >
            <LicenseText each={each} />
          </Suspense>
        )}
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  license: { gap: Tokens.space.md },
  missing: { gap: Tokens.space.sm },
});
