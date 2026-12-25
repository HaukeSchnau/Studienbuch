import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect } from "expo-router";
import type { ReactNode } from "react";

import { AccountState } from "./AccountState.ts";
import { Leave } from "../../ui/navigation/Leave.tsx";
import { ToTabs } from "../../ui/navigation/ToTabs.tsx";
import { SceneLeaves, SceneWait } from "../../ui/Scene.tsx";
import { SchoolEndedScreen } from "./SchoolEndedScreen.tsx";
import { StorageFailedScreen } from "./StorageFailedScreen.tsx";

/**
 * The tabs, unless the device could hold an account and holds none: then the sign-up waiting for
 * its mailed code, "Anmelden" after this tab signed out, else the code. One whose session ended
 * keeps its data and tabs. A keychain that failed at start says so instead (`StorageFailedScreen`),
 * and a build without a server shows the diagnostics.
 */
export function SignedIn({ children }: { readonly children: ReactNode }) {
  const access = AccountState.useAccess();
  const signingUp = useAtomValue(AccountState.signingUp);
  const signedOut = useAtomValue(AccountState.signedOut);

  if (access === "loading" || AsyncResult.isInitial(signingUp)) return <SceneWait />;

  if (access === "keychain-failed") return <StorageFailedScreen />;

  if (access !== "signed-out") return children;

  if (Option.isSome(AsyncResult.getOrElse(signingUp, () => Option.none()))) {
    return <Redirect href="/e-mail-bestaetigen" />;
  }

  return <Leave href={signedOut ? "/anmelden" : "/aktivieren"} />;
}

/**
 * The sign-in screens, while the device holds no account or one whose session ended, which signs
 * in again here and keeps its data.
 */
export function SignedOut({ children }: { readonly children: ReactNode }) {
  const access = AccountState.useAccess();

  if (access === "loading") return <SceneWait />;

  if (access === "signed-out" || access === "ended") return children;

  // The way stays on screen until the app's first gate has it.
  return (
    <>
      <SceneLeaves />
      <ToTabs />
    </>
  );
}

/**
 * The app, unless the device holds an account at its school's end: then its last step stands in
 * place of every route and of the key's upkeep, so nothing writes, syncs or signs in behind it. The
 * root layout renders it behind the app lock.
 */
export function SchoolEndedGate({ children }: { readonly children: ReactNode }) {
  return Option.match(useAtomValue(AccountState.heldAtSchoolEnd), {
    onNone: () => children,
    onSome: (accountId) => <SchoolEndedScreen accountId={accountId} />,
  });
}

/**
 * Renders nothing, and forgets the device's account once the server says it was deleted
 * (`AccountState.useForgetWhenDeleted`). The root layout renders it for the whole run.
 */
export function ForgetWhenDeleted() {
  AccountState.useForgetWhenDeleted();

  return null;
}
