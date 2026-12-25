import { Press } from "@stu/ui/Press";
import { Devices } from "@stu/api/Devices";
import { Keys } from "@stu/api/Keys";
import { WaysIn as Api } from "@stu/api/WaysIn";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { TickBox } from "@stu/ui/TickBox";
import { Tokens } from "@stu/ui/Tokens";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { type Glyph, MethodTile } from "../keys/KeysUi.tsx";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import type { WaysIn } from "./WaysIn.ts";
import { WaysInServer } from "./WaysInServer.ts";

const glyphOf: Record<WaysIn.Row["kind"], Glyph> = {
  device: "device",
  passkey: "passkey",
  card: "code",
  unknown: "passkey",
};

/** One way in: its tile, name and detail, and `trailing` at the right, such as "Entfernen". */
export function WayRow({
  row,
  detail = row.detail,
  struck = false,
  trailing,
}: {
  readonly row: WaysIn.Row;
  readonly detail?: string;
  /** The device being removed, on top of the review step. */
  readonly struck?: boolean;
  readonly trailing?: ReactNode;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.row}>
      <MethodTile glyph={glyphOf[row.kind]} />
      <View style={styles.grow}>
        <Text
          variant="headline"
          style={struck ? { textDecorationLine: "line-through", color: color.inkSoft } : null}
        >
          {row.title}
        </Text>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {detail}
        </Text>
      </View>
      {trailing}
    </View>
  );
}

/** "Entfernen" at a row's right, in red. */
export function RemoveLink({
  row,
  onPress,
  busy = false,
}: {
  readonly row: WaysIn.Row;
  readonly onPress: () => void;
  readonly busy?: boolean;
}) {
  const { color } = Theme.useTheme();

  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${row.title} entfernen`}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.target, { opacity: pressed || busy ? 0.6 : 1 }]}
    >
      <Text variant="headline" style={{ color: color.danger }}>
        Entfernen
      </Text>
    </Press>
  );
}

/** A tick that removes the row with the rest, with "Entfernen" under it. */
export function RemoveTick({
  row,
  checked,
  onChange,
}: {
  readonly row: WaysIn.Row;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.tick}>
      <TickBox
        checked={checked}
        onChange={onChange}
        label={`${row.title} entfernen`}
        color={color.ink}
      />
      <Text variant="caption" style={{ color: color.inkSoft }} importantForAccessibility="no">
        Entfernen
      </Text>
    </View>
  );
}

const isNotFresh = Schema.is(Keys.NotFresh);
const isUnreachable = Schema.is(WaysInServer.Unreachable);
const isChanged = Schema.is(Schema.Union([Keys.Stale, Api.Gone]));
const isLastWayIn = Schema.is(Api.LastWayIn);
const isSignedOut = Schema.is(Keys.SignedOut);
const isDemoAccount = Schema.is(Devices.DemoAccount);
const isProblem = Schema.is(NotebookKeys.Problem);

/** What a refused removal means for the screen. */
export type Refusal = Data.TaggedEnum<{
  NotFresh: {};
  Changed: { readonly text: string };
  /** No answer came, so the removal may have gone through. */
  Lost: { readonly text: string };
  Said: { readonly text: string };
}>;

export const Refusal = Data.taggedEnum<Refusal>();

/** The list the student decided on is out of date. */
export const changed = Refusal.Changed({
  text: "Inzwischen hat sich etwas geändert, zum Beispiel auf einem anderen Gerät. Prüf die Liste noch einmal.",
});

/**
 * How a failed removal reads; a fresh sign-in shows its own step instead. `takesNew`: whether the
 * server takes a new passkey or card now, which it doesn't before a review after a restore.
 */
export const refusalOf = (cause: Cause.Cause<unknown>, takesNew: boolean): Refusal => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));

  if (isNotFresh(error)) return Refusal.NotFresh();

  if (isChanged(error) || (isProblem(error) && error.reason === "stale")) {
    return changed;
  }

  if (isUnreachable(error) && error.why === "offline") {
    return Refusal.Lost({ text: "Ob es geklappt hat, siehst du, wenn du wieder online bist." });
  }

  return Refusal.Said({
    text: isLastWayIn(error)
      ? takesNew
        ? "Ohne E-Mail-Adresse meldest du dich nur mit einem Passkey oder deiner Notfallkarte an. Einen davon behältst du, oder du erstellst zuerst einen neuen."
        : "Ohne E-Mail-Adresse meldest du dich nur mit einem Passkey oder deiner Notfallkarte an. Einen davon behältst du. Einen neuen kannst du erstellen, sobald du hier fertig bist."
      : isSignedOut(error)
        ? "Deine Anmeldung ist abgelaufen. Melde dich neu an, dann kannst du hier etwas entfernen."
        : isDemoAccount(error)
          ? "Dieses Demo-Konto teilen sich alle Tester, darum lässt sich hier nichts entfernen."
          : isProblem(error)
            ? NotebookKeys.sentence[error.reason]
            : isUnreachable(error)
              ? NotebookKeys.sentence[error.why]
              : "Das hat nicht geklappt. Versuch es noch einmal.",
  });
};

/** Why the list of ways in doesn't show. */
export const unlistedText = (cause: Cause.Cause<unknown>) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  const why = isUnreachable(error) ? error.why : isProblem(error) ? error.reason : "offline";

  return why === "busy" || why === "server-error"
    ? NotebookKeys.sentence[why]
    : "Was dein Konto öffnet, zeigt nur der Server. Dafür braucht dein Gerät eine Verbindung.";
};

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.sm,
  },
  grow: { flex: 1, gap: Tokens.space.xxs },
  target: { minHeight: Tokens.layout.minTarget, justifyContent: "center" },
  tick: { alignItems: "center", gap: Tokens.space.xxs },
});
