import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type * as Redacted from "effect/Redacted";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { CardPdfButton, useCardPdf } from "./CardPdfButton.tsx";
import { anotherCode, CardCode, signInCardLead } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { SaveToPasswordManager } from "./PasswordManagerButtons.tsx";
import { ReadBackForm } from "./SaveCardScreen.tsx";

/** Where a new card that waits for its read-back is: its code, or typing it back. */
export function useReadBackStep() {
  return useState<"card" | "read-back">("card");
}

/**
 * A new card that signs in: the code, then typed back once (D97 Q7). Only the read-back makes it
 * count and retires the old card (`NotebookKeys.confirmCard`). Leaving before that changes nothing,
 * and an old card it `replaces` works on. `then` says what else the read-back does.
 */
export function ReadBackCard({
  accountId,
  text,
  replaces = true,
  again,
  then,
  onDone,
}: {
  readonly accountId: string;
  readonly text: Redacted.Redacted;
  readonly replaces?: boolean;
  /** An older code waits, too (`NotebookKeys.NewCard`). */
  readonly again: boolean;
  readonly then: string;
  readonly onDone: () => void;
}) {
  const { color } = Theme.useTheme();
  const [step, setStep] = useReadBackStep();
  const pdf = useCardPdf();

  if (step === "read-back") {
    return (
      <HeroScreen
        title="Einmal abtippen"
        subtitle="Tipp den Code von deiner neuen Karte ab."
        back="/profil"
        field
      >
        <Card padded>
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            So weißt du, dass du ihn richtig aufgeschrieben hast. Erst dann gilt die{" "}
            {replaces ? "neue Karte" : "Karte"}. {then}
          </Text>
          <ReadBackForm
            accountId={accountId}
            action={KeysState.confirmCard(accountId)}
            onChecked={onDone}
          />
        </Card>
        <View style={styles.again}>
          <Link label="Code noch einmal zeigen" variant="subhead" onPress={() => setStep("card")} />
        </View>
      </HeroScreen>
    );
  }

  return (
    <HeroScreen title="Deine Notfallkarte" subtitle={signInCardLead} back="/profil" field>
      <Card padded>
        <CardCode text={text} />
      </Card>
      <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
        Schreib ihn ab und heb ihn bei deinen Zeugnissen auf. Kein Screenshot: Fotos sieht jeder,
        der dein entsperrtes Gerät hat.
        {again ? ` ${anotherCode}` : null}
        {replaces
          ? " Bis du ihn gleich einmal abgetippt hast, gilt deine alte Notfallkarte weiter."
          : null}
      </Text>
      <View style={styles.actions}>
        <SaveToPasswordManager text={text} />
        <CardPdfButton text={text} signsIn />
        {/* The student says so either way: a download the browser asked about may not have happened. */}
        <Button
          label={pdf ? "Ich habe ihn gesichert" : "Ich habe ihn aufgeschrieben"}
          block
          onPress={() => setStep("read-back")}
        />
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  again: { alignItems: "center" },
  actions: { gap: Tokens.space.md },
  note: { paddingHorizontal: Tokens.space.lg },
});
