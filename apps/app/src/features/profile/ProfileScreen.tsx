import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { SubjectArt } from "@stu/domain-ui/subject/SubjectArt";
import { DayArt } from "@stu/domain-ui/timetable/DayArt";
import { Theme } from "@stu/ui/Theme";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { SecondPage } from "../../ui/SecondPage.tsx";
import { TwoPages } from "../../ui/TwoPages.tsx";
import { Links } from "../../ui/Links.ts";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { useShownOnce } from "../../ui/navigation/useShownOnce.ts";
import { SettingsGroup, SettingsRow, type SettingsRowProps } from "../../ui/SettingsRow.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { Account } from "../account/Account.ts";
import { AccountState } from "../account/AccountState.ts";
import { AddressRow } from "../account/AddressRow.tsx";
import { AddressScreen } from "../account/AddressScreen.tsx";
import { DeleteAccountButton } from "../account/DeleteAccountButton.tsx";
import { DeleteAccountScreen } from "../account/DeleteAccountScreen.tsx";
import { DiagnosticsScreen } from "../diagnostics/DiagnosticsScreen.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { AppLockRow } from "../app-lock/AppLockRow.tsx";
import { EntriesRow } from "../export/EntriesRow.tsx";
import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { KeysScreen } from "../keys/KeysScreen.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { keyReasonOf } from "../keys/KeysUi.tsx";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TermChangeRoutes } from "../term-change/TermChangeRoutes.ts";
import { useReadOnReturn } from "../ways-in/useReadOnReturn.ts";
import { AboutScreen } from "./AboutScreen.tsx";
import { Avatar } from "./Avatar.tsx";
import { useComesBack } from "./ComesBack.tsx";
import { Feedback } from "./Feedback.ts";
import { Profile } from "./Profile.ts";
import { ProfileArt } from "./ProfileArt.ts";
import type { ProfilePages } from "./ProfilePages.ts";
import { type ProfileRow, useProfilePages } from "./useProfilePages.ts";

/**
 * "Profil": who the student is, then one plain list on the canvas (D147): the way to change that, the
 * notebook's key, the account's email address, the entries as a file, the app lock and the app's own
 * pages, and under it signing out or deleting the account. Where two pages fit, the chosen one stands beside.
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
  const { arrangement, chosen, whole, touch, standing, round, row } = useProfilePages();

  const keysBeside = chosen === "geraete" && arrangement !== "One";
  // As `OwnRows`' check: a page may ask the server, and the phones build this tab behind the first screen.
  const shown = useShownOnce();

  useComesBack(accountId, keysBeside);
  useReadOnReturn(accountId, keysBeside);

  const { color } = Theme.useTheme();
  const large = useLargeFont();
  const reading = useAtomValue(OnboardingState.reading(accountId));

  // Until the notebook is read, the canvas alone, so "Profil" doesn't flash before the name.
  if (AsyncResult.isInitial(reading)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const facts = Profile.facts(reading);

  const about = [...Option.toArray(Profile.placement(facts)), ...Option.toArray(facts.school)];

  const list = (
    <HeroScreen
      title={Option.getOrElse(facts.name, () => "Profil")}
      subtitle={about.length === 0 ? undefined : about.join("\n")}
      leading={<Avatar name={facts.name} size="large" />}
    >
      <SettingsGroup>
        <OwnRows accountId={accountId} facts={facts} keys={row("geraete")} />
        <AddressRow accountId={accountId} {...row("adresse")} />
        <EntriesRow accountId={accountId} />
        <AppLockRow accountId={accountId} />
        <SettingsRow
          art={SubjectArt.drawings.seminar}
          title="Über die App"
          detail="Version, Datenschutz, Impressum"
          {...row("ueber")}
        />
        <SettingsRow
          art={ProfileArt.talk}
          title="Feedback"
          detail={`Per E-Mail an ${Links.email}`}
          {...Links.press(Feedback.mail)}
        />
        <DiagnosticsRow accountId={accountId} {...row("diagnose")} />
      </SettingsGroup>
      <View style={[styles.actions, large ? styles.stacked : null]}>
        <SignOutButton offerRefusals plain />
        <DeleteAccountButton onPress={row("loeschen").onPress} />
      </View>
    </HeroScreen>
  );

  const Page = pages[chosen];

  return (
    <TwoPages
      arrangement={arrangement}
      sheet
      whole={whole}
      onTouch={touch}
      first={list}
      second={
        <OnSecondPage.Provider value={standing}>
          {shown ? (
            <Page key={round} />
          ) : (
            <SecondPage arrangement={arrangement} sheet>
              {null}
            </SecondPage>
          )}
        </OnSecondPage.Provider>
      }
    />
  );
}

const pages: Readonly<Record<ProfilePages.Name, () => ReactNode>> = {
  geraete: KeysScreen,
  adresse: AddressScreen,
  ueber: AboutScreen,
  diagnose: DiagnosticsScreen,
  loeschen: DeleteAccountScreen,
};

/** Nothing yet, until the check may start. */
const unchecked = Atom.make<AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>>(
  AsyncResult.initial(),
);

/**
 * What the student set up, and whether the notebook opens without this device. That check derives
 * the account's keys, so it starts once Profil has been in front rather than beside the first
 * screen, and then keeps its result as the other tabs come and go.
 */
function OwnRows({
  accountId,
  facts,
  keys,
}: {
  readonly accountId: string;
  readonly facts: Profile.Facts;
  /** For "Geräte und Schlüssel". */
  readonly keys: ProfileRow;
}) {
  const summary = useAtomValue(useShownOnce() ? KeysState.summary(accountId) : unchecked);
  const notebook = keyRow(summary, KeysState.useRisk());
  const named = Option.isSome(facts.name);

  // Entries can be lost, so the notebook's note comes first, also while the check may still find one.
  const quiet = notebook.mark === "note" || notebook.pending === true;

  return (
    <>
      {named ? (
        <EditRow accountId={accountId} missing={facts.missing} mark={quiet ? "dot" : "note"} />
      ) : null}
      {Option.match(facts.ahead, {
        onNone: () => null,
        onSome: (termId) => <AheadRow accountId={accountId} termId={termId} />,
      })}
      {/* Present from the first render, so a screen reader reads what replaces "Wird geprüft". */}
      <View accessibilityLiveRegion="polite">
        <SettingsRow
          {...notebook}
          first={!named}
          art={notebook.mark === "note" ? WayArt.card : WayArt.key}
          {...keys}
        />
      </View>
    </>
  );
}

/**
 * The way to change name, class and courses, which starts each edit afresh. It names a
 * required elective the course choice lacks, as after a term change made offline.
 */
function EditRow({
  accountId,
  missing,
  mark,
}: {
  readonly accountId: string;
  readonly missing: ReadonlyArray<string>;
  /** What the row carries while something is missing. */
  readonly mark: NonNullable<SettingsRowProps["mark"]>;
}) {
  const router = useRouter();
  const reset = useAtomSet(OnboardingState.editDraft(accountId));

  return (
    <SettingsRow
      art={WayArt.pencil}
      first
      title="Profil und Kurse"
      detail={
        missing.length === 0
          ? "Name, Jahrgang, Klasse und Kurse"
          : `Noch zu wählen: ${missing.join("; ")}`
      }
      mark={missing.length > 0 ? mark : undefined}
      onPress={() => {
        reset(OnboardingState.emptyDraft);
        router.push("/profil-bearbeiten");
      }}
    />
  );
}

/** The way to change the next Halbjahr's courses between the answer and its first day. */
function AheadRow({ accountId, termId }: { readonly accountId: string; readonly termId: string }) {
  const router = useRouter();
  const reset = useAtomSet(OnboardingState.aheadDraft(accountId));

  return (
    <SettingsRow
      art={DayArt.calendar}
      title="Kurse im neuen Halbjahr"
      onPress={() => {
        reset(OnboardingState.emptyDraft);
        router.push(TermChangeRoutes.courses(termId));
      }}
    />
  );
}

/** The way to Diagnose. It names the changes this device hasn't sent yet, right above "Abmelden". */
function DiagnosticsRow({
  accountId,
  ...row
}: ProfileRow & {
  readonly accountId: string;
}) {
  const unsent = useAtomValue(AccountState.unsent(accountId));

  return (
    <SettingsRow
      art={SubjectArt.drawings.computing}
      title="Diagnose"
      detail={AsyncResult.value(unsent).pipe(
        Option.flatMap(({ count }) => Account.unsentSummary(count)),
        Option.getOrElse(() => "App, Server, Verschlüsselung und Speicher"),
      )}
      {...row}
    />
  );
}

type KeyRow = Pick<SettingsRowProps, "title" | "detail" | "mark" | "pending">;

/** The way to "Geräte und Schlüssel", by what the check found. */
function keyRow(
  summary: AsyncResult.AsyncResult<NotebookKeys.Summary, unknown>,
  risk: StoragePersistence.Risk,
): KeyRow {
  const title = "Geräte und Schlüssel";

  return AsyncResult.match(summary, {
    onInitial: () => ({ title, detail: "Wird geprüft …", pending: true }),
    onFailure: () => ({
      title,
      detail: Option.contains(keyReasonOf(summary), "locked") ? "Gesperrt" : "Nicht geprüft",
    }),
    onSuccess: ({ value }) =>
      value.securedBy === "card-or-passkey"
        ? { title, detail: "Abgesichert, auch ohne dieses Gerät" }
        : {
            title: "Notizbuch nicht abgesichert",
            detail:
              value.securedBy === "devices"
                ? NotebookKeys.onlyDevicesOpen
                : NotebookKeys.lossHere(risk, "dieses Gerät"),
            mark: "note",
          },
  });
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  // A problem signing out takes the line above both.
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  stacked: { flexDirection: "column", alignItems: "flex-start" },
});
