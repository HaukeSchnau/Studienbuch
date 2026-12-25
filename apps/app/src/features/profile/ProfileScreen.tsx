import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Links } from "../../ui/Links.ts";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { useShownOnce } from "../../ui/navigation/useShownOnce.ts";
import { SettingsGroup, SettingsRow, type SettingsRowProps } from "../../ui/SettingsRow.tsx";
import { Account } from "../account/Account.ts";
import { AccountState } from "../account/AccountState.ts";
import { AddressRow } from "../account/AddressRow.tsx";
import { DeleteAccountButton } from "../account/DeleteAccountButton.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { AppLockRow } from "../app-lock/AppLockRow.tsx";
import { EntriesRow } from "../export/EntriesRow.tsx";
import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { KeysState } from "../keys/KeysState.ts";
import { keyReasonOf } from "../keys/KeysUi.tsx";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Feedback } from "./Feedback.ts";
import { Profile } from "./Profile.ts";

/**
 * "Profil", D83's slim profile: who the student is and the way to change it, the notebook's key,
 * the account's email address, the app lock and the app's own pages (about, feedback, diagnostics),
 * and signing out or deleting the account. Settings that have no feature yet stay out.
 */
export function ProfileScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Profil" />,
    onSome: (accountId) => (
      <FirstScreen.Tab>
        <AccountProfile accountId={accountId} />
      </FirstScreen.Tab>
    ),
  });
}

function AccountProfile({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const reading = useAtomValue(OnboardingState.reading(accountId));

  // Until the notebook is read, the canvas alone, so "Profil" doesn't flash before the name.
  if (AsyncResult.isInitial(reading)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const facts = Profile.facts(reading);

  return (
    <HeroScreen
      title={Option.getOrElse(facts.name, () => "Profil")}
      subtitle={Option.getOrUndefined(Profile.placement(facts))}
      leading={<Avatar name={facts.name} />}
    >
      <FactsCard facts={facts} />
      {Option.isSome(facts.name) ? (
        <SettingsGroup title="Deine Angaben">
          <EditRow accountId={accountId} missing={facts.missing} />
        </SettingsGroup>
      ) : null}
      <SettingsGroup title="Notizbuch">
        <NotebookKeyRow accountId={accountId} />
        <EntriesRow accountId={accountId} />
      </SettingsGroup>
      <SettingsGroup title="Konto">
        <AddressRow accountId={accountId} />
      </SettingsGroup>
      <SettingsGroup title="App">
        <AppLockRow accountId={accountId} />
        <SettingsRow
          icon="info"
          tint="blue"
          seed={1}
          title="Über die App"
          detail="Version, Lizenzen, Impressum und Datenschutz"
          onPress={() => router.push("/ueber")}
        />
        <SettingsRow
          icon="chat"
          tint="amber"
          seed={3}
          title="Feedback"
          detail={`Per E-Mail an ${Links.email}`}
          {...Links.press(Feedback.mail)}
        />
        <DiagnosticsRow accountId={accountId} />
      </SettingsGroup>
      <View style={styles.actions}>
        <SignOutButton offerRefusals />
        <DeleteAccountButton />
      </View>
    </HeroScreen>
  );
}

/** The initials in a blue circle, as legacy's profile had them, or a person without a name. */
function Avatar({ name }: { readonly name: Option.Option<string> }) {
  const { subject } = Theme.useTheme();

  return (
    <View aria-hidden style={[styles.avatar, { backgroundColor: subject.blue.fill }]}>
      {Option.match(name, {
        onNone: () => <Icon name="person" color="#FFFFFF" size={30} />,
        onSome: (found) => (
          <Text variant="title2" maxFontSizeMultiplier={1} style={styles.initials}>
            {Profile.initials(found)}
          </Text>
        ),
      })}
    </View>
  );
}

/** School, Jahrgang and Klasse, each only when the device holds it. */
function FactsCard({ facts }: { readonly facts: Profile.Facts }) {
  const { color } = Theme.useTheme();

  const shown = [
    { label: "Schule", value: facts.school, wide: true },
    { label: "Jahrgang", value: Option.map(facts.gradeLevel, String), wide: false },
    { label: "Klasse", value: facts.schoolClass, wide: false },
  ].flatMap(({ label, value, wide }) =>
    Option.match(value, { onNone: () => [], onSome: (text) => [{ label, text, wide }] }),
  );

  if (shown.length === 0) return null;

  return (
    <Card style={styles.facts}>
      {shown.map(({ label, text, wide }) => (
        <View key={label} style={wide ? styles.wideFact : styles.fact}>
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {label}
          </Text>
          <Text variant="headline" weight="bold">
            {text}
          </Text>
        </View>
      ))}
    </Card>
  );
}

/**
 * The way to legacy's "Profil & Kurse bearbeiten", which starts each edit afresh. It names a
 * required elective the course choice lacks, as after a term change made offline.
 */
function EditRow({
  accountId,
  missing,
}: {
  readonly accountId: string;
  readonly missing: ReadonlyArray<string>;
}) {
  const router = useRouter();
  const reset = useAtomSet(OnboardingState.editDraft(accountId));

  return (
    <SettingsRow
      icon="edit"
      tint="blue"
      seed={5}
      title="Profil & Kurse bearbeiten"
      detail={
        missing.length === 0
          ? "Name, Jahrgang, Klasse und Kurse"
          : `Noch zu wählen: ${missing.join("; ")}`
      }
      attention={missing.length > 0}
      onPress={() => {
        reset(OnboardingState.emptyDraft);
        router.push("/profil-bearbeiten");
      }}
    />
  );
}

/** The way to Diagnose. It names the changes this device hasn't sent yet, right above "Abmelden". */
function DiagnosticsRow({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const unsent = useAtomValue(AccountState.unsent(accountId));

  return (
    <SettingsRow
      icon="pulse"
      tint="violet"
      seed={2}
      title="Diagnose"
      detail={AsyncResult.value(unsent).pipe(
        Option.flatMap(({ count }) => Account.unsentSummary(count)),
        Option.getOrElse(() => "App, Server, Verschlüsselung und Speicher"),
      )}
      onPress={() => router.push("/diagnose")}
    />
  );
}

/**
 * Whether the notebook opens without this device, with the way to "Geräte und Schlüssel". The
 * check derives the account's keys, so it starts once Profil has been in front rather than beside
 * the first screen, and then keeps its result as the other tabs come and go.
 */
function NotebookKeyRow({ accountId }: { readonly accountId: string }) {
  const shown = useShownOnce();

  // Present from the first render, so a screen reader reads the result that replaces "Wird geprüft".
  return (
    <View accessibilityLiveRegion="polite">
      {shown ? (
        <CheckedKeyRow accountId={accountId} />
      ) : (
        <KeyRowOf summary={AsyncResult.initial()} />
      )}
    </View>
  );
}

function CheckedKeyRow({ accountId }: { readonly accountId: string }) {
  return <KeyRowOf summary={useAtomValue(KeysState.summary(accountId))} />;
}

function KeyRowOf({
  summary,
}: {
  readonly summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>;
}) {
  const router = useRouter();

  return (
    <SettingsRow
      icon="key"
      tint="green"
      seed={0}
      {...keyRow(summary, KeysState.useRisk())}
      onPress={() => router.push("/notizbuch-schluessel")}
    />
  );
}

type KeyRow = Pick<SettingsRowProps, "title" | "detail" | "attention" | "pending">;

function keyRow(
  summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>,
  risk: StoragePersistence.Risk,
): KeyRow {
  const title = "Geräte und Schlüssel";

  return AsyncResult.match(summary, {
    onInitial: () => ({ title, detail: "Wird geprüft …", pending: true }),
    onFailure: () =>
      Option.contains(keyReasonOf(summary), "locked")
        ? { title, detail: "Gesperrt", attention: true }
        : { title, detail: "Nicht geprüft" },
    onSuccess: ({ value }) =>
      value.securedBy === "card-or-passkey"
        ? { title, detail: "Abgesichert, auch ohne dieses Gerät" }
        : {
            title: "Notizbuch nicht abgesichert",
            detail:
              value.securedBy === "devices"
                ? NotebookKeys.onlyDevicesOpen
                : NotebookKeys.lossHere(risk, "dieses Gerät"),
            attention: true,
          },
  });
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: "0 6px 14px rgba(0, 40, 0, 0.25)",
  },
  initials: { color: "#FFFFFF" },
  facts: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: Tokens.space.md,
    paddingHorizontal: Tokens.layout.cardPadding,
    paddingVertical: Tokens.space.lg,
  },
  fact: { width: "50%", gap: Tokens.space.xxs },
  wideFact: { width: "100%", gap: Tokens.space.xxs },
  actions: { gap: Tokens.space.md },
});
