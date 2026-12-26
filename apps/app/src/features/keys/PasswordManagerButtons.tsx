import { useAtom } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Icon } from "@stu/ui/Icon";
import { Link } from "@stu/ui/Link";
import { OnPaper } from "@stu/ui/OnPaper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { PasswordManager } from "../../infra/password-manager/PasswordManager.ts";
import { passwordManager } from "../../infra/password-manager/platform.ts";
import { ProblemBox } from "../account/AccountForm.tsx";
import { KeysState } from "./KeysState.ts";
import type { SavedCard } from "./SavedCard.ts";

// The Notfallkarte and the phone's password manager: saving a new card there, and fetching a saved
// one into a code field. Neither shows where the platform has no password manager, as on the web.

type Stage = Data.TaggedEnum<{
  Offer: { readonly problem: Option.Option<string> };
  Check: { readonly user: string; readonly problem: Option.Option<string> };
  Saved: { readonly user: string };
}>;

const Stage = Data.taggedEnum<Stage>();

/**
 * Where the save is: offered, waiting for the student to fetch the entry once, or done, with what
 * the last press there answered.
 */
export function useSaveStage() {
  return useState<Stage>(Stage.Offer({ problem: Option.none() }));
}

type Why = (PasswordManager.Problem | SavedCard.Other)["_tag"];

/** Why a save, check or fetch didn't go through. A defect counts as failed. */
const whyOf = (cause: Cause.Cause<PasswordManager.Problem | SavedCard.Other>): Why =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => "PasswordManager.Failed",
    onSome: (error) => error._tag,
  });

const tried = "Das hat nicht geklappt. Versuch es noch einmal.";
const noManager = "Auf diesem Gerät ist kein Passwortmanager eingerichtet.";

// iOS answers an empty list as a closed one, before it shows anything (`tellsOutcome`).
const notChosen = "Keine Notfallkarte ausgewählt. Erscheint keine Auswahl,";

/** What a failed save says. A closed sheet changed nothing and says nothing. */
const saveProblem = (why: Why): Option.Option<string> => {
  switch (why) {
    case "PasswordManager.Cancelled":
      return Option.none();
    case "PasswordManager.Unavailable":
      return Option.some(`${noManager} Schreib den Code ab.`);
    case "PasswordManager.Empty":
    case "SavedCard.Other":
    case "PasswordManager.Failed":
      return Option.some(tried);
  }
};

/** What a failed read-back says. Only iOS reads back, so a closed list may also be an empty one. */
const checkProblem = (why: Why, user: string): Option.Option<string> => {
  switch (why) {
    case "PasswordManager.Cancelled":
      return Option.some(`${notChosen} ist sie nicht angekommen. Sicher sie noch einmal.`);
    case "SavedCard.Other":
      return Option.some(`Das ist ein anderer Eintrag. Wähl „${user}“.`);
    case "PasswordManager.Empty":
      return Option.some("Da ist keine Notfallkarte angekommen. Sicher sie noch einmal.");
    case "PasswordManager.Unavailable":
      return Option.some(noManager);
    case "PasswordManager.Failed":
      return Option.some(tried);
  }
};

/** A refusal in words. */
function Problem({ text }: { readonly text: Option.Option<string> }) {
  const { color } = Theme.useTheme();

  return Option.match(text, {
    onNone: () => null,
    onSome: (said) => (
      <Alert announcement={said}>
        <Text variant="subhead" style={[styles.center, { color: color.danger }]}>
          {said}
        </Text>
      </Alert>
    ),
  });
}

/**
 * "Im Passwortmanager sichern" under a new card. Where the platform doesn't say whether the save
 * landed (iOS), the student fetches the entry once, which proves it is there and shows where.
 */
export function SaveToPasswordManager({ text }: { readonly text: Redacted.Redacted }) {
  return Option.isSome(passwordManager) ? <Save text={text} /> : null;
}

function Save({ text }: { readonly text: Redacted.Redacted }) {
  const { color } = Theme.useTheme();
  const [stage, setStage] = useSaveStage();
  const [saved, save] = useAtom(KeysState.savePassword, { mode: "promiseExit" });
  const [checked, check] = useAtom(KeysState.checkSaved, { mode: "promiseExit" });
  const busy = saved.waiting || checked.waiting;

  const onSave = async () => {
    const exit = await save(text);

    if (Exit.isSuccess(exit)) {
      const { user, landed } = exit.value;

      return setStage(
        landed ? Stage.Saved({ user }) : Stage.Check({ user, problem: Option.none() }),
      );
    }

    const problem = saveProblem(whyOf(exit.cause));
    setStage(
      stage._tag === "Check" ? Stage.Check({ ...stage, problem }) : Stage.Offer({ problem }),
    );
  };

  const onCheck = async (user: string) => {
    const exit = await check(text);

    setStage(
      Exit.isSuccess(exit)
        ? Stage.Saved({ user: exit.value })
        : Stage.Check({ user, problem: checkProblem(whyOf(exit.cause), user) }),
    );
  };

  return Stage.$match(stage, {
    Saved: ({ user }) => (
      <View style={styles.saved} accessibilityLiveRegion="polite">
        <Icon name="check" color={color.accent} size={20} />
        <Text variant="subhead" style={[styles.grow, { color: color.inkSoft }]}>
          {`Gesichert. In deinem Passwortmanager heißt der Eintrag „${user}“.`}
        </Text>
      </View>
    ),
    Check: ({ user, problem }) => (
      <>
        <Text variant="subhead" style={[styles.center, { color: color.inkSoft }]}>
          Hol die Notfallkarte einmal aus deinem Passwortmanager. Dann weißt du, dass sie dort
          angekommen ist und wo du sie findest.
        </Text>
        <Problem text={problem} />
        <Button
          kind="secondary"
          label="Notfallkarte holen"
          block
          busy={checked.waiting}
          disabled={saved.waiting}
          onPress={() => void onCheck(user)}
        />
        {/* iOS doesn't report a declined save sheet. */}
        <View style={styles.again}>
          <Link
            label="Noch einmal sichern"
            variant="subhead"
            disabled={busy}
            onPress={() => void onSave()}
          />
        </View>
      </>
    ),
    Offer: ({ problem }) => (
      <>
        <Button
          kind="secondary"
          label="Im Passwortmanager sichern"
          block
          busy={saved.waiting}
          onPress={() => void onSave()}
        />
        <Problem text={problem} />
      </>
    ),
  });
}

/** What a failed fetch says. Android reports a closed list, so it says nothing there. */
const fetchProblem = (why: Why, tellsOutcome: boolean): Option.Option<string> => {
  switch (why) {
    case "PasswordManager.Cancelled":
      return tellsOutcome
        ? Option.none()
        : Option.some(`${notChosen} ist in deinem Passwortmanager keine gespeichert.`);
    case "SavedCard.Other":
      return Option.some("Das ist keine Notfallkarte. Wähl einen Eintrag „Notfallkarte vom …“.");
    case "PasswordManager.Empty":
      return Option.some("In deinem Passwortmanager ist keine Notfallkarte gespeichert.");
    case "PasswordManager.Unavailable":
      return Option.some(noManager);
    case "PasswordManager.Failed":
      return Option.some(tried);
  }
};

interface FetchProps {
  readonly onCard: (text: string) => void;
  readonly disabled: boolean;
  /** On the way in's green, where it stays light in the dark, as the paper it belongs to. */
  readonly onSky?: boolean;
}

/**
 * "Aus dem Passwortmanager holen" below a code field (`CardCodeField`): fills it with the card from
 * the entry the student chooses. An entry that holds no card fills nothing, so a real password
 * never shows.
 */
export function FetchFromPasswordManager(props: FetchProps) {
  return Option.isSome(passwordManager) ? (
    <Fetch {...props} tellsOutcome={passwordManager.value.tellsOutcome} />
  ) : null;
}

function Fetch({
  onCard,
  disabled,
  onSky = false,
  tellsOutcome,
}: FetchProps & { readonly tellsOutcome: boolean }) {
  const [fetched, fetch] = useAtom(KeysState.fetchCard, { mode: "promiseExit" });

  const onPress = async () => {
    const exit = await fetch();

    if (Exit.isSuccess(exit)) onCard(Redacted.value(exit.value));
  };

  const problem = AsyncResult.isFailure(fetched)
    ? fetchProblem(whyOf(fetched.cause), tellsOutcome)
    : Option.none<string>();

  const Around = onSky ? OnPaper : View;

  return (
    <Around style={styles.fetch}>
      <Button
        kind="secondary"
        label="Aus dem Passwortmanager holen"
        block
        busy={fetched.waiting}
        disabled={disabled}
        onPress={() => void onPress()}
      />
      {Option.match(problem, {
        onNone: () => null,
        onSome: (said) => <ProblemBox>{said}</ProblemBox>,
      })}
    </Around>
  );
}

const styles = StyleSheet.create({
  fetch: { gap: Tokens.space.md },
  center: { textAlign: "center" },
  saved: { flexDirection: "row", gap: Tokens.space.sm, alignItems: "flex-start" },
  grow: { flex: 1 },
  again: { alignItems: "center" },
});
