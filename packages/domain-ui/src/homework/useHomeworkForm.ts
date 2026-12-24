import { useEffect, useRef, useState, type ComponentRef } from "react";
import type { TextInput } from "react-native";

import type { Values } from "./HomeworkForm.tsx";
import type { Feel } from "./useHomeworkList.tsx";

/** What a homework still needs before it can be saved, in the sheet's order. */
export type Missing = "course" | "title" | "due";

const missing = ({ courseId, title, dueOn }: Values): Missing | undefined =>
  courseId === null ? "course" : title.trim() === "" ? "title" : dueOn === null ? "due" : undefined;

/**
 * The sheet's button, which stands below the form: `press` saves, or shows what is missing. That part
 * shakes its head, and an empty line takes the keyboard. Pass `form` to `HomeworkForm`.
 */
export function useHomeworkForm({
  values,
  onSave,
  onFeel,
}: {
  readonly values: Values;
  readonly onSave: () => void;
  readonly onFeel: Feel;
}) {
  const title = useRef<ComponentRef<typeof TextInput>>(null);
  const [shakes, setShakes] = useState({ course: 0, title: 0, due: 0 });

  // The sheet opens, from wherever it was asked for.
  useEffect(() => onFeel("light"), [onFeel]);

  return {
    form: { title, shakes },
    press: () => {
      const part = missing(values);

      if (part === undefined) {
        onSave();

        return;
      }

      onFeel("firm");
      setShakes((now) => ({ ...now, [part]: now[part] + 1 }));

      if (part === "title") title.current?.focus();
    },
  };
}
