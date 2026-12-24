import { Alert } from "@stu/ui/Alert";
import { Arrive } from "@stu/ui/Arrive";
import { Icon } from "@stu/ui/Icon";
import { Link, type LinkProps } from "@stu/ui/Link";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusWhenLost } from "@stu/ui/useFocusWhenLost";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Href } from "expo-router";
import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import { StyleSheet, View, type TextInput } from "react-native";

import { RouteLink } from "../../ui/navigation/RouteLink.tsx";
import { SkyText } from "../../ui/Scene.tsx";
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

/** A word in a lead that matters, such as the address a code went to. Everything on the green is white, so a line under it marks it. */
export function SkyStrong({ children }: { readonly children: string }) {
  return <SkyText style={styles.skyStrong}>{children}</SkyText>;
}

/** What a step asks for or explains in small text, on a sheet of paper on the green. */
export function Sheet({ children }: { readonly children: ReactNode }) {
  return <Paper style={styles.sheet}>{children}</Paper>;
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
        style={[styles.problem, { backgroundColor: color.dangerTint }]}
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

/** A text button on the green of the way in, white and underlined. */
export function SkyLink(props: Omit<LinkProps, "tone" | "variant">) {
  return <Link {...props} tone="sky" />;
}

/** `OtherWay` on the green of the way in: "Noch kein Konto? Code eingeben". */
export function SkyWay({ question, label, href, back = false, onPress }: OtherWayProps) {
  return (
    <View style={styles.skyWay}>
      {question === undefined ? null : <SkyText>{question}</SkyText>}
      <RouteLink label={label} tone="sky" href={href} dismissTo={back} onPress={onPress} />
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

const styles = StyleSheet.create({
  // mt-4, text-base, centred
  lead: { marginTop: Tokens.space.lg, fontSize: 16, lineHeight: 24, textAlign: "center" },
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
  skyStrong: { textDecorationLine: "underline" },
  sheet: { gap: Tokens.space.lg },
  skyWay: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    columnGap: Tokens.space.sm,
  },
  note: { fontSize: 14, lineHeight: 20, fontWeight: "400" },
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
