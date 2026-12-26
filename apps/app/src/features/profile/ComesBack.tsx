import { RegistryContext, useAtom } from "@effect/atom-react";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useIsFocused, useRouter } from "expo-router";
import { use, useEffect } from "react";

import { beside } from "../../ui/useSecond.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { ProfilePages } from "./ProfilePages.ts";

const waits = Atom.make(false).pipe(Atom.keepAlive);

/**
 * A new Notfallkarte takes the place of all tabs until the student has it, and they come back at the
 * Übersicht. Made beside Profil's list, it leads back there, where the page then says "Abgesichert". One
 * from anywhere else, such as the page a notice opens, finds Profil behind it and doesn't.
 */
export function useComesBack(accountId: string, besideList: boolean) {
  const registry = use(RegistryContext);
  const focused = useIsFocused();

  const note = useStableCallback(() => {
    const card = AsyncResult.value(registry.get(KeysState.pendingCard(accountId)));

    if (focused && besideList && Option.exists(Option.flatten(card), NotebookKeys.inCardStep)) {
      registry.set(waits, true);
    }
  });

  useEffect(() => note, [note]);
}

/** Leads back to Profil's list as the tabs come back, for `ComesBack`, which stands with them. */
export function useLeadsBack() {
  const router = useRouter();
  const [waiting, setWaiting] = useAtom(waits);

  const go = useStableCallback(() => {
    setWaiting(false);
    router.navigate({ pathname: "/profil", params: beside(ProfilePages.param, "geraete") });
  });

  useEffect(() => {
    if (waiting) go();
  }, [waiting, go]);
}

/** `useLeadsBack` for the tabs, below the step that takes their place. */
export function ComesBack() {
  useLeadsBack();

  return null;
}
