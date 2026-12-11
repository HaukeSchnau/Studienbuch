import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Links } from "../../ui/Links.ts";
import { Licenses } from "./Licenses.ts";

const facts = (each: Licenses.Package) =>
  [each.version, ...Option.toArray(each.license)].join(" · ");

/** "Open-Source-Lizenzen", behind "Über die App": every package in the app, as legacy listed them. */
export function LicensesScreen() {
  const router = useRouter();
  const { color } = Theme.useTheme();

  return (
    <HeroScreen
      title="Open-Source-Lizenzen"
      subtitle={`${String(Licenses.all.length)} Pakete, auf denen die App aufbaut`}
      back="/ueber"
    >
      <Card style={styles.list}>
        {Licenses.all.map((each, index) => (
          <Pressable
            key={each.key}
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/lizenz", params: { paket: each.key } })}
            style={({ pressed }) => [
              styles.row,
              index === 0 ? null : { borderTopColor: color.hairline, borderTopWidth: 1 },
              pressed ? { backgroundColor: color.accentTint } : null,
            ]}
          >
            <View style={styles.text}>
              <Text variant="headline" weight="bold">
                {each.name}
              </Text>
              <Text variant="subhead" style={{ color: color.inkSoft }}>
                {facts(each)}
              </Text>
            </View>
            <Icon name="chevron" color={color.inkSoft} size={22} />
          </Pressable>
        ))}
      </Card>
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
    <HeroScreen title={each.name} subtitle={facts(each)} back="/lizenzen">
      <Card style={styles.license}>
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
                <Pressable accessibilityRole="link" onPress={() => Links.open(source)}>
                  <Text variant="body" style={{ color: color.action }}>
                    {source}
                  </Text>
                </Pressable>
              ),
            })}
          </View>
        ) : (
          <Text variant="footnote" weight="regular" selectable>
            {each.texts.map(Licenses.reflow).join("\n\n")}
          </Text>
        )}
      </Card>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: Tokens.space.xs, paddingHorizontal: Tokens.space.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: 56,
    paddingVertical: Tokens.space.sm,
    paddingHorizontal: Tokens.space.sm,
    cursor: "pointer",
  },
  text: { flex: 1, gap: Tokens.space.xxs },
  license: { gap: Tokens.space.md, padding: Tokens.layout.cardPadding },
  missing: { gap: Tokens.space.sm },
});
