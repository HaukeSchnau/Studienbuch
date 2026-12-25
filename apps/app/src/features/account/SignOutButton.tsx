import { RegistryContext, useAtom, useAtomMount } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { use } from "react";

import { type Answer, useConfirm } from "../../ui/useConfirm.tsx";
import { AbsencesRoutes } from "../absences/AbsencesRoutes.ts";
import { GradesRoutes } from "../grades/GradesRoutes.ts";
import { HomeworkRoutes } from "../homework/HomeworkRoutes.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Account } from "./Account.ts";
import { ProblemText, reasonOf } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";

/** The page that shows an area's refused changes at its top. */
const cards = {
  homework: HomeworkRoutes.list,
  absences: AbsencesRoutes.list,
  grades: GradesRoutes.tab,
} as const;

/**
 * "Abmelden": asks first unless nothing would be lost (`Account.signOutWarning`), then forgets this
 * device's account. Before that it offers "Ansehen" for refused changes, else "Notfallkarte
 * erstellen" where only this device opens the notebook. Neither while `offerCard` is false, as
 * behind the app lock, where no other screen can open. Android's alert has room for one of them.
 */
export function SignOutButton({ offerCard = true }: { readonly offerCard?: boolean }) {
  const access = AccountState.useAccess();
  const account = KeysState.useAccountId();

  if (access !== "signed-in" && access !== "ended") return null;

  return Option.match(account, {
    onNone: () => null,
    onSome: (accountId) => <SignOut accountId={accountId} offerCard={offerCard} />,
  });
}

function SignOut({
  accountId,
  offerCard,
}: {
  readonly accountId: string;
  readonly offerCard: boolean;
}) {
  const router = useRouter();
  const registry = use(RegistryContext);
  const [checked, check] = useAtom(KeysState.checkSignOut(accountId), { mode: "promiseExit" });
  const [result, signOut] = useAtom(AccountState.signOut, { mode: "promiseExit" });
  const confirm = useConfirm();

  // Reading what only this device holds starts the account's engine, so it is current at the press.
  useAtomMount(AccountState.unsent(accountId));

  const status = KeysState.status(accountId);
  useAtomMount(status);
  useAtomMount(AccountState.refusalArea(accountId));

  const press = async (): Promise<void> => {
    const notebook = AsyncResult.fromExit(await check());
    // After the check, which can take seconds: a change saved meanwhile counts too.
    const unsent = registry.get(AccountState.unsent(accountId));

    const warning = Account.signOutWarning(unsent, notebook);

    // A locked notebook shows no cards.
    const refusedIn = Option.contains(NotebookKeys.unlocked(registry.get(status)), true)
      ? Option.flatten(AsyncResult.value(registry.get(AccountState.refusalArea(accountId))))
      : Option.none();

    const answer = await Option.match(warning, {
      onNone: () => Promise.resolve<Answer>("proceed"),
      onSome: ({ paragraphs, offerCard: cardHelps }) =>
        confirm.ask({
          title: "Abmelden?",
          paragraphs,
          proceed: "Trotzdem abmelden",
          instead: !offerCard
            ? undefined
            : Option.isSome(refusedIn)
              ? "Ansehen"
              : cardHelps
                ? "Notfallkarte erstellen"
                : undefined,
        }),
    });

    if (answer === "instead") {
      router.push(
        Option.match(refusedIn, {
          onNone: () => "/notizbuch-schluessel" as const,
          onSome: (area) => cards[area],
        }),
      );
    }

    if (answer !== "proceed") return;

    const exit = await signOut(
      AsyncResult.isSuccess(unsent) ? Option.some(unsent.value) : Option.none(),
    );

    // A change saved after the question isn't lost unasked: the question comes again with it.
    if (
      Option.exists(
        Exit.findErrorOption(exit),
        (error) => error._tag === "AccountEngine.MoreUnsent",
      )
    ) {
      await press();
    }
  };

  return (
    <>
      <ProblemText reason={reasonOf(result)} />
      {/* Not `busy`: that disables the button, which then loses the focus the dialog returns. */}
      <Button
        kind="quiet"
        label="Abmelden"
        onPress={() => {
          if (!checked.waiting) void press();
        }}
      />
      {confirm.dialog}
    </>
  );
}
