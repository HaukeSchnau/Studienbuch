import { useEffect, useRef, useState, type ComponentRef } from "react";
import type { TextInput } from "react-native";

import { useDateCalendar } from "../calendar/DateChips.tsx";
import type { Values } from "./HomeworkForm.tsx";
import type { Feel } from "./useHomeworkList.tsx";
import { usePhotoChoice } from "./usePhotoChoice.ts";

/** What a homework still needs before it can be saved, in the sheet's order. */
type Missing = "course" | "title" | "due";

const firstMissing = ({ courseId, title, dueOn }: Values): Missing | undefined =>
  courseId === null ? "course" : title.trim() === "" ? "title" : dueOn === null ? "due" : undefined;

/** Said above the button. The empty line needs no words: it takes the keyboard. */
const words = { course: "Wähl noch ein Fach.", title: undefined, due: "Wähl noch ein Datum." };

/**
 * What the sheet keeps while it is open, for `HomeworkForm`, and its button, which stands below the
 * form: `press` saves, or shows what is missing. That part shakes its head, and `missing` says it
 * until it is there.
 */
export function useHomeworkForm({
  values,
  reading = false,
  onSave,
  onFeel,
}: {
  readonly values: Values;
  /** A photo was chosen and is still being read. */
  readonly reading?: boolean;
  readonly onSave: () => void;
  readonly onFeel: Feel;
}) {
  const title = useRef<ComponentRef<typeof TextInput>>(null);
  const [shakes, setShakes] = useState({ course: 0, title: 0, due: 0 });
  const [asked, setAsked] = useState<Missing>();
  // Once it shows it stays, so nothing closes under a student who clears it.
  const [description, setDescription] = useState<"folded" | "wanted" | "there">("folded");
  const calendar = useDateCalendar();
  const photoChoice = usePhotoChoice(reading, onFeel);
  const part = firstMissing(values);

  if (description === "folded" && values.description !== "") setDescription("there");

  // The sheet opens, from wherever it was asked for.
  useEffect(() => onFeel("light"), [onFeel]);

  return {
    form: {
      title,
      shakes,
      calendar,
      description,
      onDescribe: () => setDescription("wanted"),
      photoChoice,
    },
    missing: part !== undefined && part === asked ? words[part] : undefined,
    press: () => {
      setAsked(part);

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
