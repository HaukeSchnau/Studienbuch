import { RegistryContext } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Arrive } from "@stu/ui/Arrive";
import { Icon } from "@stu/ui/Icon";
import { SuccessTick } from "@stu/ui/SuccessTick";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useFocusWhenLost } from "@stu/ui/useFocusWhenLost";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { Href } from "expo-router";
import { use, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { StyleSheet, View, type TextInput } from "react-native";

import { RouteLink } from "../../ui/navigation/RouteLink.tsx";
import { Account } from "./Account.ts";
import { AccountState } from "./AccountState.ts";

// What the account screens share inside the sign-in card, after the old web's auth-shell.tsx: the
// sentence under a title, the one error box, the way to the other screen, the "oder" between two
// ways in, the passkey sentence, the reason behind a failed run, whether it runs and the credentials
// being typed.

/** The sentence under a step's title, centred in the softer ink. */
export function Lead({ children }: { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <Arrive delay={220}>
      <Text style={[styles.lead, { color: color.inkSoft }]}>{children}</Text>
    </Arrive>
  );
}

/**
 * The old web's good-news layout (AuthDone): a tick that draws itself over a centred title, then
 * the sentence. Its title has no swoosh, because the tick already marks it.
 */
export function Done({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const { color } = Theme.useTheme();
  const focus = useFocusOnMount();

  return (
    <Arrive duration={480} style={styles.done}>
      <SuccessTick />
      {/* The good news takes the focus, so a screen reader announces the step. */}
      <View
        ref={focus}
        accessible
        accessibilityRole="header"
        accessibilityLabel={title}
        tabIndex={-1}
        style={styles.focusable}
      >
        <Text variant="title1" style={[styles.doneTitle, { color: color.accent }]}>
          {title}
        </Text>
      </View>
      <Text style={[styles.lead, { color: color.inkSoft }]}>{children}</Text>
    </Arrive>
  );
}

/** A word in a lead that matters, such as the address a code went to, in full ink. */
export function Strong({ children }: { readonly children: string }) {
  const { color } = Theme.useTheme();

  return <Text style={[styles.strong, { color: color.ink }]}>{children}</Text>;
}

/** The fields and buttons of a step, under its title and lead. */
export function Form({ children }: { readonly children: ReactNode }) {
  return <View style={styles.form}>{children}</View>;
}

/**
 * What went wrong, as the old web's one error box per form, read out as soon as it shows (the
 * phones announce it, the web's alert role reads it). One box rather than one per field, because
 * a sign-in can't tell which of its two fields was wrong. A submit that failed left the focus
 * nowhere, so the box takes it.
 */
export function ProblemBox({ children }: { readonly children: string }) {
  return <Problem key={children}>{children}</Problem>;
}

function Problem({ children }: { readonly children: string }) {
  const { color } = Theme.useTheme();
  const focus = useFocusWhenLost();

  return (
    <Arrive from="above" duration={320}>
      <View
        ref={focus}
        tabIndex={-1}
        style={[styles.problem, styles.focusable, { backgroundColor: color.dangerTint }]}
      >
        <Alert announcement={children}>
          <Text variant="subhead" style={[styles.problemText, { color: color.danger }]}>
            {children}
          </Text>
        </Alert>
      </View>
    </Arrive>
  );
}

/**
 * The error box with the sentence for an account problem, if there is one. A locked account the
 * device holds also gets the way to its id in "Diagnose", which the school passes on with a
 * request to delete it.
 */
export function ProblemText({ reason }: { readonly reason: Option.Option<Account.Reason> }) {
  const access = AccountState.useAccess();

  return Option.match(reason, {
    onNone: () => null,
    onSome: (found) => {
      const box = <ProblemBox>{Account.sentence[found]}</ProblemBox>;

      return found === "account-locked" && access === "ended" ? (
        <View style={styles.withLink}>
          {box}
          <View style={styles.centred}>
            <RouteLink label="Konto-ID für deine Schule" variant="subhead" href="/diagnose" />
          </View>
        </View>
      ) : (
        box
      );
    },
  });
}

export interface OtherWayProps {
  /** Left out where the link says it all, as "Zurück zur Anmeldung". */
  readonly question?: string;
  readonly label: string;
  readonly href: Href;
  /** Goes back to `href` when it is already on the stack, as "Anmelden" from "Konto erstellen". */
  readonly back?: boolean;
  /** Runs as the step changes, as "Abbrechen" ends the sign-up. */
  readonly onPress?: () => void;
}

/**
 * "Schon ein Konto? Anmelden" at the foot of the card. Every step has one, because every step can
 * be the wrong one to be on.
 */
export function OtherWay({ question, label, href, back = false, onPress }: OtherWayProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.otherWay}>
      {question === undefined ? null : (
        <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
          {question}
        </Text>
      )}
      <RouteLink label={label} variant="subhead" href={href} dismissTo={back} onPress={onPress} />
    </View>
  );
}

/** The line with "oder" between two ways in. */
export function Or() {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.or} aria-hidden>
      <View style={[styles.rule, { backgroundColor: color.hairline }]} />
      <Text variant="footnote" weight="regular" style={{ color: color.inkSoft }}>
        oder
      </Text>
      <View style={[styles.rule, { backgroundColor: color.hairline }]} />
    </View>
  );
}

/** A sentence about passkeys, with the passkey icon in its green tile. */
export function PasskeyLead({ children }: { readonly children: string }) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.passkey}>
      <View style={[styles.passkeyTile, { backgroundColor: color.accentTint }]}>
        <Icon name="passkey" color={color.accent} size={26} />
      </View>
      <Text variant="callout" style={styles.grow}>
        {children}
      </Text>
    </View>
  );
}

/**
 * Why the last run of an account action failed, if it did and it says. "signed-out" only reaches a
 * run a sign-out took over from, which no screen waits for, so it never shows.
 */
export const reasonOf = (
  result: AsyncResult.AsyncResult<unknown, Account.Problem | { readonly _tag: string }>,
) =>
  Option.flatMap(AsyncResult.error(result), (error) =>
    error._tag === "Account.Problem" && "reason" in error && error.reason !== "signed-out"
      ? Option.some(error.reason)
      : Option.none(),
  );

/** The reason inside a failed run's exit, to decide where to go next. */
export const reasonOfExit = (
  exit: Exit.Exit<unknown, Account.Problem | { readonly _tag: string }>,
) =>
  Exit.isFailure(exit)
    ? Option.flatMap(Cause.findErrorOption(exit.cause), (error) =>
        error._tag === "Account.Problem" && "reason" in error
          ? Option.some(error.reason)
          : Option.none(),
      )
    : Option.none();

/**
 * The text of a sign-in form's fields, kept while the screen is open, and the password field, which
 * the email field's return key moves to.
 */
export function useCredentials(initialEmail = "") {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);

  return {
    email,
    setEmail,
    password,
    setPassword,
    passwordField,
    toPassword: () => passwordField.current?.focus(),
  };
}

/**
 * Whether `action` runs now, read from the registry when called. A submit must not start a second
 * run of an action that isn't concurrent, which would interrupt the first, and Enter can submit
 * again before the screen drew the first run.
 */
export function useRunning(action: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>) {
  const registry = use(RegistryContext);

  return () => registry.get(action).waiting;
}

const styles = StyleSheet.create({
  // mt-4, text-base, centred
  lead: { marginTop: Tokens.space.lg, fontSize: 16, lineHeight: 24, textAlign: "center" },
  done: { alignItems: "center" },
  // The focus moves here by script, so the browser's ring would only flash.
  focusable: { outlineStyle: "solid", outlineWidth: 0 },
  // text-3xl
  doneTitle: {
    marginTop: Tokens.space.lg,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "700",
    textAlign: "center",
  },
  strong: { fontSize: 16, lineHeight: 24 },
  form: { marginTop: Tokens.space.xl, gap: Tokens.space.lg },
  // rounded-2xl, px-4, py-3, text-sm
  problem: {
    borderRadius: Tokens.radius.field,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.md,
  },
  problemText: { fontSize: 14, lineHeight: 20, fontWeight: "400" },
  withLink: { gap: Tokens.space.sm },
  centred: { alignItems: "center" },
  // mt-6, centred, text-sm
  otherWay: {
    marginTop: Tokens.space.xl,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    columnGap: Tokens.space.xs,
  },
  note: { fontSize: 14, lineHeight: 20, fontWeight: "400" },
  // gap-3, text-xs
  or: {
    marginVertical: Tokens.space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
  },
  rule: { flex: 1, height: StyleSheet.hairlineWidth * 2 },
  passkey: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  passkeyTile: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  grow: { flex: 1 },
});
