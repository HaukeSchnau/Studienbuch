import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { Image, StyleSheet, View } from "react-native";

import appIcon from "../../../assets/icon.png";
import { BuildInfo } from "../../infra/updates/BuildInfo.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { SettingsGroup, SettingsRow } from "../../ui/SettingsRow.tsx";
import { Links } from "../../ui/Links.ts";
import { Licenses } from "./Licenses.ts";

const legalIcon = { "/impressum": "document", "/datenschutz": "shield" } as const;

/**
 * "Über die App", behind Profil, as legacy's About: which app this is and its version, the owner,
 * the open-source licences, and the ways to the Impressum, the Datenschutzerklärung and to us.
 */
export function AboutScreen() {
  const router = useRouter();
  const { color } = Theme.useTheme();

  return (
    <HeroScreen
      title="Studienbuch"
      subtitle={`Version ${BuildInfo.label}`}
      back="/profil"
      leading={
        <Image source={appIcon} accessibilityIgnoresInvertColors style={styles.icon} aria-hidden />
      }
    >
      <SettingsGroup title="Rechtliches">
        {Links.legal.flatMap((page, index) =>
          Option.match(Links.url(page.path), {
            onNone: () => [],
            onSome: (href) => [
              <SettingsRow
                key={page.path}
                icon={legalIcon[page.path]}
                tint="slate"
                seed={index}
                title={page.label}
                detail="Öffnet im Browser"
                onPress={() => Links.open(href)}
              />,
            ],
          }),
        )}
        <SettingsRow
          icon="book"
          tint="teal"
          seed={2}
          title="Open-Source-Lizenzen"
          detail={`${String(Licenses.all.length)} Pakete, auf denen die App aufbaut`}
          onPress={() => router.push("/lizenzen")}
        />
      </SettingsGroup>
      <SettingsGroup title="Kontakt">
        <SettingsRow
          icon="mail"
          tint="blue"
          seed={3}
          title="E-Mail an uns"
          detail={Links.email}
          onPress={() => Links.open(Links.mail("Frage zum Studienbuch"))}
        />
      </SettingsGroup>
      <View style={styles.legalese}>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          © Urbs UG (haftungsbeschränkt), Hamburg
        </Text>
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  icon: { width: 64, height: 64, borderRadius: 16 },
  legalese: { alignItems: "center", paddingVertical: Tokens.space.sm },
});
