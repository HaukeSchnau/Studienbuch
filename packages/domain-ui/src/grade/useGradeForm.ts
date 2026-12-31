import { useEffect, useState } from "react";

import type { Values } from "./GradeForm.tsx";
import type { Graded } from "./GradeOverview.tsx";

/** What a grade still needs before it can be saved, in the sheet's order. */
type Missing = "course" | "kind" | "value";

const firstMissing = ({ kind, value }: Values, hasCourse: boolean): Missing | undefined =>
  !hasCourse ? "course" : kind === null ? "kind" : value === null ? "value" : undefined;

const words = (missing: Missing, scale: Graded) =>
  missing === "course"
    ? "Wähl noch ein Fach."
    : missing === "kind"
      ? "Wähl noch: Klausur, Mündlich oder Zeugnis."
      : scale === "Points"
        ? "Dreh noch auf deine Punkte."
        : "Dreh noch auf deine Note.";

/**
 * What the sheet keeps while it is open, for `GradeForm`, and its button, which stands below the form:
 * `press` saves, or shows what is missing. That part shakes its head, and `missing` says it until it is
 * there.
 */
export function useGradeForm({
  hasCourse,
  values,
  scale,
  onSave,
  onFeel,
}: {
  /** Whether the sheet knows the course, which it opened for or the student picked in it. */
  readonly hasCourse: boolean;
  readonly values: Values;
  readonly scale: Graded;
  readonly onSave: () => void;
  readonly onFeel: (feel: "light" | "firm") => void;
}) {
  const [shakes, setShakes] = useState({ course: 0, kind: 0, value: 0 });
  const [asked, setAsked] = useState<Missing>();
  const part = firstMissing(values, hasCourse);

  // The sheet opens, from wherever it was asked for.
  useEffect(() => onFeel("light"), [onFeel]);

  return {
    form: { shakes },
    missing: part !== undefined && part === asked ? words(part, scale) : undefined,
    press: () => {
      setAsked(part);

      if (part === undefined) {
        onSave();

        return;
      }

      onFeel("firm");
      setShakes((now) => ({ ...now, [part]: now[part] + 1 }));
    },
  };
}
