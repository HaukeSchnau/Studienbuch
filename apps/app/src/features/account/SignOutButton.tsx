import { RegistryContext, useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { Absence, Grade, Homework, Studienbuch } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { use } from "react";
import { StyleSheet, View } from "react-native";

import { download } from "../../infra/device/download.ts";
import type { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { type Answer, useConfirm } from "../../ui/useConfirm.tsx";
import { AbsencesRoutes } from "../absences/AbsencesRoutes.ts";
import { EntriesState } from "../export/EntriesState.ts";
import { GradesRoutes } from "../grades/GradesRoutes.ts";
import { HomeworkRoutes } from "../homework/HomeworkRoutes.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Account } from "./Account.ts";
import { ProblemText, reasonOf, SkyLink } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";

/** The pages that show their area's refused changes and replaced versions at the top. */
const pages = [
  ["homework", Homework.Row.name, HomeworkRoutes.list],
  ["absences", Absence.Row.name, AbsencesRoutes.list],
  ["grades", Grade.Row.name, GradesRoutes.tab],
] as const;

/** The first page that shows one of them, for "Ansehen". */
const pageOf = ({ refusals, replaced }: AccountEngine.Unsent) =>
  pages.find(
    ([area, table]) =>
      refusals.some(Studienbuch.shownIn(area)) || replaced.some((each) => each.table === table),
  )?.[2];

/** What the question offers in place of signing out. */
interface Way {
  readonly label: string;
  readonly go: () => void;
}

/**
 * "Abmelden": asks first unless nothing would be lost (`Account.signOutWarning`), then forgets this
 * device's account. `offerCard` is false where no page for a card can open, as behind the app lock.
 * `offerRefusals` is for inside the tabs, where the entries can be saved too. Android's alert has room
 * for one way out: the file where all entries may be lost, then a look at the changes.
 */
export function SignOutButton({
  offerCard = true,
  offerRefusals = false,
  plain = false,
  link = false,
  atFoot = false,
}: {
  readonly offerCard?: boolean;
  readonly offerRefusals?: boolean;
  /** Words without a pill, for a row of them on the canvas, where a problem takes a line of its own. */
  readonly plain?: boolean;
  /** For the green, such as a scene's corner. A failure shows below it, so the link stays put. */
  readonly link?: boolean;
  /** For a `link` at the foot of its screen, where a failure has room only above it. */
  readonly atFoot?: boolean;
}) {
  const access = AccountState.useAccess();
  const account = KeysState.useAccountId();

  if (access !== "signed-in" && access !== "ended") return null;

  return Option.match(account, {
    onNone: () => null,
    onSome: (accountId) => (
      <SignOut
        accountId={accountId}
        offerCard={offerCard}
        offerRefusals={offerRefusals}
        plain={plain}
        link={link}
        atFoot={atFoot}
      />
    ),
  });
}

function SignOut({
  accountId,
  offerCard,
  offerRefusals,
  plain,
  link,
  atFoot,
}: {
  readonly accountId: string;
  readonly offerCard: boolean;
  readonly offerRefusals: boolean;
  readonly plain: boolean;
  readonly link: boolean;
  readonly atFoot: boolean;
}) {
  const router = useRouter();
  const registry = use(RegistryContext);
  const [checked, check] = useAtom(KeysState.checkSignOut(accountId), { mode: "promiseExit" });
  const [result, signOut] = useAtom(AccountState.signOut, { mode: "promiseExit" });
  const confirm = useConfirm();
  // Signing out deletes what the file is made of, so the button waits for it.
  const making = useAtomValue(EntriesState.making(accountId));

  // Reading what only this device holds starts the account's engine, so it is current at the press.
  useAtomMount(AccountState.unsent(accountId));

  const press = async (): Promise<void> => {
    const notebook = AsyncResult.fromExit(await check());

    // The student can start the file while the check runs. Under the question nothing can.
    if (registry.get(EntriesState.making(accountId))) return;

    // After the check, which can take seconds: a change saved meanwhile counts too.
    const unsent = registry.get(AccountState.unsent(accountId));

    // Unknown counts as a public computer, whose words fit everywhere.
    const keepsNothing = AsyncResult.getOrElse(registry.get(AccountState.keepsNothing), () => true);

    const warning = Account.signOutWarning(unsent, notebook, {
      behindLock: !offerCard,
      savesFiles: Option.isSome(download) && !keepsNothing,
    });

    // A locked notebook's pages show neither changes nor entries. Read only at a press inside the
    // tabs, as reading the status starts work on the key, which waits behind the app lock.
    const readable =
      offerRefusals &&
      Option.contains(NotebookKeys.unlocked(registry.get(KeysState.status(accountId))), true);

    const page = readable
      ? AsyncResult.value(unsent).pipe(Option.flatMapNullishOr(pageOf))
      : Option.none();

    const wayFor = (offer: Account.SignOutWarning["offer"]): Way | undefined => {
      if (offer === "entries" && readable && EntriesState.isReady(registry, accountId)) {
        return {
          label: "Einträge sichern",
          go: () => registry.set(EntriesState.save(accountId), "with-photos"),
        };
      }

      if (Option.isSome(page)) {
        return { label: "Ansehen", go: () => router.push(page.value) };
      }

      if (offer === "card" && offerCard) {
        return {
          label: "Notfallkarte erstellen",
          go: () => router.push("/notizbuch-schluessel"),
        };
      }

      // The card step stands in place of the tabs and shows the code.
      return offer === "code" && offerCard
        ? { label: "Code ansehen", go: () => router.dismissTo("/") }
        : undefined;
    };

    const way = Option.getOrUndefined(Option.map(warning, ({ offer }) => wayFor(offer)));

    const answer = await Option.match(warning, {
      onNone: () => Promise.resolve<Answer>("proceed"),
      onSome: ({ paragraphs }) =>
        confirm.ask({
          title: "Abmelden?",
          paragraphs,
          proceed: "Trotzdem abmelden",
          instead: way?.label,
        }),
    });

    if (answer === "instead") way?.go();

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

  const problem = <ProblemText reason={reasonOf(result)} />;
  const below = link && !atFoot;

  // The check isn't `busy`: that disables the button, which then loses the focus the dialog returns.
  const start = () => {
    if (!checked.waiting) void press();
  };

  return (
    <>
      {below ? null : plain ? <View style={styles.line}>{problem}</View> : problem}
      {link ? (
        <SkyLink label="Abmelden" busy={making} onPress={start} />
      ) : plain ? (
        <Link tone="accent" label="Abmelden" busy={making} onPress={start} />
      ) : (
        <Button kind="quiet" label="Abmelden" busy={making} onPress={start} />
      )}
      {below ? problem : null}
      {confirm.dialog}
    </>
  );
}

const styles = StyleSheet.create({ line: { width: "100%" } });
