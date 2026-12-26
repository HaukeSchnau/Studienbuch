import { useCallback, useEffect, useRef } from "react";
import { Alert, type AlertButton, Platform } from "react-native";

import { isHurried } from "./hurry.ts";

/** A question before a step that matters. "Abbrechen" comes with every one. */
export interface Question {
  readonly title: string;
  readonly paragraphs: ReadonlyArray<string>;
  /** The step it guards, drawn as destructive, such as "Trotzdem abmelden". */
  readonly proceed: string;
  /** `proceed` destroys nothing yet, such as "Weiter" to a first step, so it is a plain button. */
  readonly harmless?: boolean;
  /**
   * It takes no answer that comes at once, for what can't be undone: the second tap of a double one, or
   * a finger that hammers, may land on `proceed`.
   */
  readonly unhurried?: boolean;
  /** A safer way on, offered first, such as "Notfallkarte erstellen". */
  readonly instead?: string | undefined;
}

/** `cancel` also when the question closes without a choice. */
export type Answer = "proceed" | "instead" | "cancel";

/**
 * Asks with the system alert; `useConfirm.web.tsx` draws the web's dialog, which `dialog` renders.
 * While `askable` is false a question answers `cancel` unasked. The app can't close an open system
 * alert, so it answers `cancel` once its screen is gone, as when the app lock closed over it.
 */
export function useConfirm(askable = true) {
  const shown = useRef(true);

  useEffect(() => {
    shown.current = true;

    return () => {
      shown.current = false;
    };
  }, []);

  const ask = useCallback(
    (question: Question) =>
      new Promise<Answer>((settle) => {
        if (!askable) {
          settle("cancel");

          return;
        }

        const resolve = (answer: Answer) => settle(shown.current ? answer : "cancel");

        const show = () => {
          const since = performance.now();

          const cancel: AlertButton = {
            text: "Abbrechen",
            style: "cancel",
            onPress: () => resolve("cancel"),
          };

          const proceed: AlertButton = {
            text: question.proceed,
            style: question.harmless === true ? "default" : "destructive",
            // The system closed the alert with the tap, so it asks again.
            onPress: () => (isHurried(question, since) ? show() : resolve("proceed")),
          };

          const instead: ReadonlyArray<AlertButton> =
            question.instead === undefined
              ? []
              : [{ text: question.instead, onPress: () => resolve("instead") }];

          // Android shows the last button as positive, the one before as negative and a third one
          // apart on the left. iOS puts Abbrechen last on its own.
          const buttons =
            Platform.OS === "android"
              ? instead.length === 0
                ? [cancel, proceed]
                : [proceed, cancel, ...instead]
              : [...instead, proceed, cancel];

          Alert.alert(question.title, question.paragraphs.join("\n\n"), buttons, {
            cancelable: true,
            onDismiss: () => resolve("cancel"),
          });
        };

        show();
      }),
    [askable],
  );

  return { ask, dialog: null };
}
