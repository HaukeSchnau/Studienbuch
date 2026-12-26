import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { RouteLink } from "../../ui/navigation/RouteLink.tsx";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Choices, Waiting } from "../onboarding/OnboardingScreen.tsx";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { GradesRoutes } from "./GradesRoutes.ts";

/**
 * "Kurse eintragen" and "Kurse ändern" from Noten: the first start's Jahrgang and course steps for
 * an ended Halbjahr without a Kurswahl, over the whole screen, then back to Noten on that Halbjahr.
 * "Speichern" writes on this device first, so it needs no connection. Noten empties the draft as it
 * opens the steps, with the Jahrgang they start from.
 */
export function PastTermScreen() {
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();

  return Option.match(Option.all([KeysState.useAccountId(), Option.fromNullishOr(halbjahr)]), {
    onNone: () => <Redirect href={GradesRoutes.tab} />,
    onSome: ([accountId, termId]) => <Past accountId={accountId} termId={termId} />,
  });
}

function Past({ accountId, termId }: { readonly accountId: string; readonly termId: string }) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const reading = useAtomValue(OnboardingState.steps({ accountId, termId }));
  const draft = useAtomValue(OnboardingState.pastDraft(accountId));
  const save = useAtomSet(OnboardingState.pastDraft(accountId));
  const back = GradesRoutes.term(termId);
  const cancel = () => save(OnboardingState.emptyDraft);
  const snapshot = Option.flatten(AsyncResult.value(reading));

  if (!AsyncResult.isSuccess(draft) || AsyncResult.isInitial(reading)) {
    return (
      <Shell back={back} cancel={cancel}>
        <Waiting school={false} />
      </Shell>
    );
  }

  return Option.match(
    Option.flatMap(snapshot, (each) => Option.map(each.term, (term) => ({ each, term }))),
    {
      onNone: () => <Redirect href={back} />,
      onSome: ({ each, term }) => (
        <Shell back={back} cancel={cancel}>
          <Choices
            flow={{
              kind: "past",
              name: term.name,
              removable: Option.isSome(term.enrollment),
              saved: () => router.dismissTo(back),
              isOpen,
            }}
            accountId={accountId}
            snapshot={each}
            start="courses"
            draft={OnboardingState.draftFor(draft.value, each)}
          />
        </Shell>
      ),
    },
  );
}

/** The first start's frame, with "Abbrechen" back to Noten. */
function Shell({
  back,
  cancel,
  children,
}: {
  readonly back: ReturnType<typeof GradesRoutes.term>;
  readonly cancel: () => void;
  readonly children: ReactNode;
}) {
  return (
    <AuthShell>
      {children}
      <View style={styles.cancel}>
        <RouteLink label="Abbrechen" variant="subhead" href={back} dismissTo onPress={cancel} />
      </View>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  cancel: { alignItems: "center", marginTop: Tokens.space.lg },
});
