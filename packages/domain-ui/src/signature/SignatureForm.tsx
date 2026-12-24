import type { Signature } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { FormProblem } from "../refusal/FormProblem.tsx";
import { SignatureText } from "./SignatureText.ts";
import { SignatureView } from "./SignatureView.tsx";
import type { SignatureDrawing } from "./useSignatureDrawing.ts";

declare module "react-native" {
  interface ViewStyle {
    /** The browser's `touch-action`, as Expo declares it: `none` leaves every touch to the app. */
    touchAction?: string;
  }
}

export interface SignatureFormProps {
  readonly drawing: SignatureDrawing;
  readonly onSave: (strokes: Signature.Strokes) => void;
  readonly onBack: () => void;
  /** Why this device refused the last save, as a sentence. */
  readonly problem?: string | undefined;
}

/**
 * The field someone signs on, with what happens to the drawing and "Speichern" once there is one.
 * Put it outside every scroll view, which would cut fast strokes short on a phone.
 */
export function SignatureForm({ drawing, onSave, onBack, problem }: SignatureFormProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.form}>
      <View
        style={[styles.frame, { borderColor: color.fieldEdge, backgroundColor: color.surface }]}
      >
        <View
          accessible
          role="img"
          aria-label={`Feld zum Unterschreiben, ${drawing.empty ? "noch leer" : "mit Zeichnung"}`}
          style={styles.pad}
          {...drawing.pad}
        >
          <View pointerEvents="none" style={[styles.line, { borderColor: color.inkSoft }]} />
          <SignatureView strokes={drawing.path} />
        </View>
      </View>
      <Text variant="footnote" style={{ color: color.inkSoft }}>
        {SignatureText.privacy}
      </Text>
      {problem === undefined ? null : <FormProblem problem={problem} />}
      <View style={styles.actions}>
        <Link
          label="Zeichnung löschen"
          variant="subhead"
          disabled={drawing.empty}
          onPress={drawing.clear}
        />
        <View style={styles.end}>
          <Button small kind="secondary" label="Zurück" onPress={onBack} />
          <Button
            small
            kind="action"
            label="Speichern"
            disabled={drawing.empty}
            onPress={() => Option.map(drawing.signature(), onSave)}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.md },
  // Clear of the screen's edge, where Android takes a stroke for the way back.
  frame: {
    borderWidth: 1,
    borderRadius: Tokens.radius.field,
    marginHorizontal: Tokens.space.lg,
    overflow: "hidden",
  },
  pad: { cursor: "pointer", touchAction: "none", userSelect: "none" },
  line: {
    position: "absolute",
    left: Tokens.space.lg,
    right: Tokens.space.lg,
    bottom: "22%",
    borderTopWidth: 1,
  },
  // At large text the buttons move below the link.
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.sm,
  },
  end: { flexDirection: "row", flexGrow: 1, justifyContent: "flex-end", gap: Tokens.space.sm },
});
