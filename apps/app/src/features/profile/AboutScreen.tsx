import { SubjectArt } from "@stu/domain-ui/subject/SubjectArt";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { useRouter } from "expo-router";
import { Image, StyleSheet } from "react-native";

import appIcon from "../../../assets/icon.png";
import { BuildInfo } from "../../infra/updates/BuildInfo.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { SettingsGroup, SettingsRow } from "../../ui/SettingsRow.tsx";
import { Links } from "../../ui/Links.ts";
import { WayArt } from "../../ui/WayArt.ts";
import { Licenses } from "./Licenses.ts";

const legalArt = { "/impressum": WayArt.sheet, "/datenschutz": WayArt.safe } as const;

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
      bar={{}}
      leading={
        <Image source={appIcon} accessibilityIgnoresInvertColors style={styles.icon} aria-hidden />
      }
    >
      <SettingsGroup>
        {Links.legal.map((page, index) => (
          <SettingsRow
            key={page.path}
            first={index === 0}
            art={legalArt[page.path]}
            title={page.label}
            detail="Öffnet im Browser"
            {...Links.press(page.href)}
          />
        ))}
        <SettingsRow
          first={Links.legal.length === 0}
          art={SubjectArt.drawings.german}
          title="Open-Source-Lizenzen"
          detail={`${String(Licenses.all.length)} Pakete, auf denen die App aufbaut`}
          onPress={() => router.push("/lizenzen")}
        />
        <SettingsRow
          art={WayArt.mail}
          title="E-Mail an uns"
          detail={Links.email}
          {...Links.press(Links.mail("Frage zum Studienbuch"))}
        />
      </SettingsGroup>
      <Text variant="footnote" style={{ color: color.inkSoft }}>
        © Urbs UG (haftungsbeschränkt), Hamburg
      </Text>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  icon: { width: 64, height: 64, borderRadius: 16 },
});
