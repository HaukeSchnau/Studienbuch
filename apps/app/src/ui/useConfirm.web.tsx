import { Button } from "@stu/ui/Button";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Option from "effect/Option";
import { useCallback, useEffect, useId, useState } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";

import { SheetFrame } from "./SheetFrame.tsx";
import { useBreath } from "./useBreath.web.ts";
import type { Answer, Question } from "./useConfirm.tsx";

interface Asked {
  readonly question: Question;
  readonly answer: (answer: Answer) => void;
}

/**
 * useConfirm.tsx on the web, where the system alert does nothing: our dialog, as `dialog` for the
 * screen to render. It traps the focus, and Escape or a click beside it answers `cancel`. Once
 * `askable` turns false, an open question closes as `cancel`.
 */
export function useConfirm(askable = true) {
  const [asked, setAsked] = useState(Option.none<Asked>());

  const ask = useCallback(
    (question: Question) =>
      new Promise<Answer>((resolve) => {
        const answer = (given: Answer) => {
          setAsked(Option.none());
          resolve(given);
        };

        setAsked(Option.some({ question, answer }));
      }),
    [],
  );

  useEffect(() => {
    if (!askable && Option.isSome(asked)) asked.value.answer("cancel");
  }, [askable, asked]);

  // Not drawn for the frame before the effect closes it either.
  const dialog = Option.match(
    Option.filter(asked, () => askable),
    {
      onNone: () => null,
      onSome: (each) => <Dialog {...each} />,
    },
  );

  return { ask, dialog };
}

function Dialog({ question, answer }: Asked) {
  const { color, elevation } = Theme.useTheme();
  const title = useFocusOnMount();
  const titleId = useId();
  const textId = useId();
  const destroys = question.harmless !== true;
  const waits = useBreath(destroys);

  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={() => answer("cancel")}
      aria-labelledby={titleId}
      aria-describedby={textId}
    >
      <View style={styles.backdrop}>
        {/* A click beside the dialog cancels. A plain View, because react-native-web gives every
            Pressable a tabindex, and the modal's focus trap moves to anything that has one. */}
        <View
          aria-hidden
          onStartShouldSetResponder={() => true}
          // The second click of a double one doesn't close it either.
          onResponderRelease={() => (waits ? undefined : answer("cancel"))}
          style={[StyleSheet.absoluteFill, styles.scrim]}
        />
        <View
          style={[
            styles.card,
            {
              backgroundColor: color.surface,
              borderColor: color.cardEdge,
              boxShadow: elevation.float,
            },
          ]}
        >
          <SheetFrame widest={widest}>
            {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the dialog's own scroll, so a short or zoomed window doesn't cut the question off; it sits above any header */}
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
              {/* The question takes the focus, so a screen reader reads it before the choices. */}
              <View ref={title} tabIndex={-1}>
                <Heading
                  variant="title2"
                  nativeID={titleId}
                  accessibilityRole="header"
                  aria-level={2}
                >
                  {question.title}
                </Heading>
              </View>
              <View nativeID={textId} style={styles.text}>
                {question.paragraphs.map((paragraph) => (
                  <Text key={paragraph} style={{ color: color.inkSoft }}>
                    {paragraph}
                  </Text>
                ))}
              </View>
              <View style={styles.choices}>
                {question.instead === undefined ? null : (
                  <Button label={question.instead} block onPress={() => answer("instead")} />
                )}
                <Button
                  label={question.proceed}
                  kind={destroys ? "danger" : "filled"}
                  block
                  disabled={waits}
                  onPress={() => answer("proceed")}
                />
                <Button label="Abbrechen" kind="secondary" block onPress={() => answer("cancel")} />
              </View>
            </ScrollView>
          </SheetFrame>
        </View>
      </View>
    </Modal>
  );
}

const widest = 440;

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Tokens.space.lg,
  },
  scrim: { backgroundColor: "rgba(0, 0, 0, 0.45)", cursor: "auto" },
  card: {
    width: "100%",
    maxWidth: widest,
    maxHeight: "100%",
    overflow: "hidden",
    borderRadius: Tokens.radius.card,
    borderWidth: 1,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: Tokens.space.lg, padding: Tokens.layout.cardPadding },
  text: { gap: Tokens.space.md },
  choices: { gap: Tokens.space.md },
});
