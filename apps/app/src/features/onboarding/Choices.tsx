import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";

import type { Onboarding } from "./Onboarding.ts";

/**
 * One amber line per Prüfungsfach the choice leaves out, saying how the student adds it back.
 * `finish` is the step's button, such as "Fertig".
 */
export function LeftOutNotes({
  leftOut,
  finish,
}: {
  readonly leftOut: ReadonlyArray<Onboarding.LeftOut>;
  readonly finish: string;
}) {
  const { color } = Theme.useTheme();

  return leftOut.map(({ examSubject, subject, addable }) => (
    <Text key={examSubject} variant="footnote" style={{ color: color.warning }}>
      {`${subject} ist dein Prüfungsfach (${GradeText.examSubject(examSubject)}), aber nicht belegt. ${
        addable
          ? "Tippe darauf, um es zu wählen."
          : `Sobald du auf ${finish} getippt hast, kannst du dein Prüfungsfach unter Noten ändern.`
      }`}
    </Text>
  ));
}
