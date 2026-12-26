import { Tokens } from "@stu/ui/Tokens";

/** What stands where in a sheet's scrolled content, in points from its top. */
export interface Measured {
  /** The field the keyboard types into. */
  readonly field: { readonly top: number; readonly height: number };
  readonly content: number;
  /** The height left to scroll in. */
  readonly room: number;
}

/**
 * How far a sheet scrolls while its field has the keyboard: to its end, so what follows the field stays
 * in view with it, such as the date below homework's line. The field itself comes first where both
 * don't fit, and its last line where it is taller than the room.
 */
export const revealed = ({ field, content, room }: Measured): number => {
  const above = field.top - Tokens.space.sm;
  const below = field.top + field.height + Tokens.space.sm;

  return Math.max(0, Math.min(content - room, above), below - room);
};

/**
 * Whether something opened in a part that was `before` points high and is `now`. In an empty one, 0
 * points high as before it is measured, nothing did: its content only came, such as a notice. The phones
 * round each height, so one that stayed can differ by a fraction.
 */
export const grew = (before: number, now: number): boolean => before > 0 && now >= before + 1;
