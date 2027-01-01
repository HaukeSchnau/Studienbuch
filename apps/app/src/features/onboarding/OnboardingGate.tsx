import { useAtomMount, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, type ReactNode, useState } from "react";

import { SceneWait } from "../../ui/Scene.tsx";
import { useAfterStart } from "../../ui/useAfterStart.ts";
import { Walk } from "../../ui/Walk.ts";
import { CourseHistoryState } from "../course-history/CourseHistoryState.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { OpeningNotebook, useOpening } from "../keys/OpeningNotebook.tsx";
import { TermChangeState } from "../term-change/TermChangeState.ts";
import { CardTrouble, SaveCardScreen, useStepCard } from "../keys/SaveCardScreen.tsx";
import { EndScene, useEnding } from "./EndScene.tsx";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingScreen } from "./OnboardingScreen.tsx";
import { OnboardingState } from "./OnboardingState.ts";

/**
 * The tabs, unless the student hasn't finished the first start (`Onboarding.next`): then the first
 * start in their place. A new account without an address saves its Notfallkarte before anything
 * else, locked or not. Only an unlocked device can read the encrypted name, so a locked one shows
 * the tabs with AccountNotice's way to unlock, and an account without a school shows them too.
 */
export function OnboardingGate({ children }: { readonly children: ReactNode }) {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => children,
    onSome: (accountId) => (
      <Fragment key={accountId}>
        <Gate accountId={accountId}>{children}</Gate>
        <Upkeep accountId={accountId} />
      </Fragment>
    ),
  });
}

/**
 * Whether the tabs showed already while the server gave no answer about the key. They stay then
 * while the notebook opens, as tabs that go and come back start on the Übersicht again.
 */
export function useTabsStay(showing: boolean) {
  const [stay, setStay] = useState(false);

  if (showing && !stay) setStay(true);

  return stay;
}

function Gate({
  accountId,
  children,
}: {
  readonly accountId: string;
  readonly children: ReactNode;
}) {
  const status = useAtomValue(KeysState.status(accountId));
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const [ending, setEnding] = useEnding(accountId);
  const pending = useAtomValue(KeysState.pendingCard(accountId));
  const opens = useOpening(accountId);

  const tabsStay = useTabsStay(
    !opens &&
      Option.isSome(NotebookKeys.unopened(status)) &&
      AsyncResult.isSuccess(pending) &&
      !Option.exists(pending.value, NotebookKeys.inCardStep),
  );

  // A card the student saved already, as one typed to sign in, waits for the server without a step,
  // and so does a new one the server may not hold yet.
  const step = useStepCard(
    pending.pipe(AsyncResult.value, Option.flatten, Option.filter(NotebookKeys.inCardStep)),
  );

  // The first start's last step outlives its screen here, and goes with the account at sign-out.
  // So does its draft, which the card step writes as the gate moves on to the new card.
  useAtomMount(OnboardingState.finish(accountId));
  useAtomMount(OnboardingState.draft(accountId));

  if (AsyncResult.isInitial(pending)) return <SceneWait />;

  // The device couldn't keep or read a new card: the first start waits until it can.
  if (AsyncResult.isFailure(pending)) return <CardTrouble accountId={accountId} />;

  if (Option.isSome(step.card)) {
    return <SaveCardScreen accountId={accountId} card={step.card.value} passed={step.passed} />;
  }

  const unlocked = NotebookKeys.unlocked(status);

  if (Option.isNone(unlocked) || opens) return <OpeningNotebook accountId={accountId} />;

  const opened = Option.match(ending, {
    onNone: () => <Opened>{children}</Opened>,
    onSome: (each) => (
      <EndScene {...each} accountId={accountId} onOpen={() => setEnding(Option.none())} />
    ),
  });

  if (!unlocked.value) return opened;

  return AsyncResult.match(reading, {
    onInitial: () => (tabsStay ? opened : <SceneWait />),
    onFailure: () => opened,
    onSuccess: ({ value }) => {
      const next = Onboarding.next(value);

      return next === "done" || (next === "waiting" && tabsStay) ? (
        opened
      ) : (
        <OnboardingScreen accountId={accountId} reading={value} />
      );
    },
  });
}

/** What the app does by itself for the notebook, whichever screen is open. No page waits for it. */
export function Upkeep({ accountId }: { readonly accountId: string }) {
  // Not after the start: a student who only glances at the app each time would never be settled.
  useAtomMount(TermChangeState.settle(accountId));

  return useAfterStart() ? <Runs accountId={accountId} /> : null;
}

function Runs({ accountId }: { readonly accountId: string }) {
  useAtomMount(OnboardingState.dropOutlived(accountId));
  // Every Kurswahl the device holds gets its copy in the notebook.
  useAtomMount(CourseHistoryState.keep(accountId));

  return null;
}

/** The app itself, which ends the way in. */
function Opened({ children }: { readonly children: ReactNode }) {
  Walk.useArrived();

  return children;
}
