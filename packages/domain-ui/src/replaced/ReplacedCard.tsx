import type { Homework, Signature } from "@stu/core";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { PlainNote } from "@stu/ui/Note";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HomeworkPhoto } from "../homework/HomeworkPhoto.ts";
import { RefusalText } from "../refusal/RefusalText.ts";
import { SignatureView } from "../signature/SignatureView.tsx";

/** A version of an entry that a change on this device replaced, as its card shows it. */
export interface ReplacedVersion {
  /** Which text or signature it is, such as "Beschreibung: Aufsatz". */
  readonly about: string;
  readonly sentence: string;
  readonly texts: ReadonlyArray<string>;
  /** The photos taking it brings back, for `ReplacedCardProps.pictures`. */
  readonly photos?: Homework.Row["attachments"];
  /** Whose signatures a whole entry comes back with, in one line. */
  readonly signers?: string | undefined;
  /** Every signature of a whole entry, for the PDF, which draws them. */
  readonly signatures?: ReadonlyArray<{
    readonly name: string;
    readonly strokes: Signature.Strokes;
  }>;
  readonly drawing?: { readonly strokes: Signature.Strokes; readonly day: string } | undefined;
  /** What taking it brings with it, or why it can't be taken yet. */
  readonly hint?: string | undefined;
  /** Absent while it can't be taken. */
  readonly take?: string | undefined;
  readonly leave: string;
}

export interface ReplacedCardProps {
  readonly version: ReplacedVersion;
  /** The version's photos, drawn. */
  readonly pictures?: ReactNode;
  /** Why the device refused to take it. Its tag picks the sentence. */
  readonly failed?: { readonly _tag: string } | undefined;
  readonly onTake: () => void;
  readonly onLeave: () => void;
  /** False while the card's screen is behind another one, which reads the same card out. */
  readonly announce: boolean;
}

/**
 * Keeps a text or signature only this device has, until the student takes it or lets it go. White
 * paper, as nothing has to be done: the entry stands either way.
 */
export function ReplacedCard({
  version,
  pictures,
  failed,
  onTake,
  onLeave,
  announce,
}: ReplacedCardProps) {
  return (
    <Alert announcement={spoken(version, failed)} announce={announce}>
      <PlainNote style={styles.note}>
        <Content version={version} pictures={pictures} failed={failed} />
        <View style={styles.actions}>
          {version.take === undefined ? null : (
            <Button small kind="outline" label={version.take} onPress={onTake} />
          )}
          <Link variant="subhead" label={version.leave} onPress={onLeave} />
        </View>
      </PlainNote>
    </Alert>
  );
}

const spoken = (
  { about, sentence, photos = [], hint }: ReplacedVersion,
  failed: ReplacedCardProps["failed"],
): string =>
  [
    `${about}${HomeworkPhoto.spoken(photos.length)}.`,
    sentence,
    ...(hint === undefined ? [] : [hint]),
    ...(failed === undefined ? [] : [RefusalText.sentence(failed)]),
  ].join(" ");

/** On the paper, whose colours are the light ones (`OnPaper`). */
function Content({
  version,
  pictures,
  failed,
}: Pick<ReplacedCardProps, "version" | "pictures" | "failed">) {
  const { color } = Theme.useTheme();
  const { about, sentence, texts, signers, drawing, hint } = version;

  return (
    <View style={styles.text}>
      <Text variant="headline" weight="heavy">
        {about}
      </Text>
      <Text variant="callout">{sentence}</Text>
      {texts.map((text, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the lines have no id and never move
        <Text key={index} variant="callout" selectable>
          {`„${text}“`}
        </Text>
      ))}
      {pictures}
      {signers === undefined ? null : <Text variant="callout">{signers}</Text>}
      {drawing === undefined ? null : (
        <View style={styles.drawing}>
          <SignatureView strokes={drawing.strokes} />
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {drawing.day}
          </Text>
        </View>
      )}
      {hint === undefined ? null : (
        <Text variant="callout" weight="bold">
          {hint}
        </Text>
      )}
      {failed === undefined ? null : (
        <Text variant="callout" weight="bold" style={{ color: color.danger }}>
          {RefusalText.sentence(failed)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { gap: Tokens.space.sm },
  text: { gap: Tokens.space.xxs },
  // About as large as on the absence's own page.
  drawing: { maxWidth: 260 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Tokens.space.lg,
  },
});
