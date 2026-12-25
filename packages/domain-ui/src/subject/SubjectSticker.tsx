import { Drawing } from "@stu/ui/Drawing";
import { Sticker } from "@stu/ui/Sticker";

import { SubjectArt } from "./SubjectArt.ts";

/** A subject's sticker without its blob, for a surface in the subject's own colour. */
export function SubjectSticker({
  art,
  size,
  grey = false,
}: {
  readonly art: SubjectArt.Name;
  readonly size: number;
  /** Without its colours, on a lesson that is cancelled. */
  readonly grey?: boolean;
}) {
  const drawing = SubjectArt.drawings[art];

  return <Drawing xml={grey ? Sticker.grey(drawing) : drawing} size={size} />;
}
