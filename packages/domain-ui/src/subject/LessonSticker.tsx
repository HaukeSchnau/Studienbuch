import { SubjectBlob } from "@stu/ui/SubjectBlob";
import { Theme } from "@stu/ui/Theme";

import type { SubjectMark } from "./SubjectMark.ts";
import { SubjectSticker } from "./SubjectSticker.tsx";

/** A lesson's sticker on its own: the subject's drawing or its letters, grey when the lesson is off. */
export function LessonSticker({
  mark,
  off,
  size,
}: {
  readonly mark: SubjectMark.Mark;
  readonly off: boolean;
  readonly size: number;
}) {
  const { color, subject } = Theme.useTheme();

  return mark.art === undefined ? (
    <SubjectBlob
      drawing={undefined}
      label={mark.letters}
      tint={off ? color.hairline : subject[mark.slot].tint}
      ink={off ? color.inkSoft : subject[mark.slot].text}
      seed={mark.seed}
      size={size}
    />
  ) : (
    <SubjectSticker art={mark.art} size={size} grey={off} />
  );
}
