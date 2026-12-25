import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { RouteLink } from "../../ui/navigation/RouteLink.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Choices, Waiting } from "../onboarding/OnboardingScreen.tsx";
import { OnboardingState } from "../onboarding/OnboardingState.ts";

/** Where the edit starts and ends. */
const profilRoute = "/profil";

/**
 * "Profil & Kurse bearbeiten", as legacy's settings sheet had it: the first start's two steps over
 * the whole screen, starting from what the notebook holds, then back to Profil. "Fertig" writes on
 * this device first, so an edit made offline shows at once and waits in the outbox. A device that
 * can't read the name, as a locked one, has nothing to edit and goes back to Profil.
 */
export function ProfileEditScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <Redirect href={profilRoute} />,
    onSome: (accountId) => <Edit accountId={accountId} />,
  });
}

function Edit({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const draft = useAtomValue(OnboardingState.editDraft(accountId));
  const save = useAtomSet(OnboardingState.editDraft(accountId));
  const cancel = () => save(OnboardingState.emptyDraft);
  const now = AsyncResult.value(reading);

  const waiting = Option.filter(now, (each) => each._tag === "Waiting");

  if (!AsyncResult.isSuccess(draft) || AsyncResult.isInitial(reading) || Option.isSome(waiting)) {
    return (
      <Shell cancel={cancel}>
        <Waiting school={Option.exists(waiting, (each) => each.school)} />
      </Shell>
    );
  }

  const snapshot = Option.flatMap(now, (each) =>
    each._tag === "Ready" && each.snapshot.profile.displayName !== undefined
      ? Option.some(each.snapshot)
      : Option.none(),
  );

  if (Option.isNone(snapshot)) return <Redirect href={profilRoute} />;

  return (
    <Shell cancel={cancel}>
      <Choices
        flow={{ kind: "edit", saved: () => router.dismissTo(profilRoute) }}
        accountId={accountId}
        snapshot={snapshot.value}
        start="who"
        draft={OnboardingState.draftFor(draft.value, snapshot.value)}
      />
    </Shell>
  );
}

/** The first start's frame, with "Abbrechen" where the first start has "Abmelden". */
function Shell({
  cancel,
  children,
}: {
  readonly cancel: () => void;
  readonly children: ReactNode;
}) {
  return (
    <AuthShell>
      {children}
      <View style={styles.cancel}>
        <RouteLink
          label="Abbrechen"
          variant="subhead"
          href={profilRoute}
          dismissTo
          onPress={cancel}
        />
      </View>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  cancel: { alignItems: "center", marginTop: Tokens.space.lg },
});
