import { type TextLines, useTextLines } from "./useTextLines.ts";

/** The last line of a text, for a drawing that follows it, as the swoosh under a title that wraps. */
export function useLastLine(): Omit<TextLines, "lines"> & {
  readonly line: NonNullable<TextLines["lines"]>[number] | undefined;
} {
  const { lines, ...measuring } = useTextLines();

  return { ...measuring, line: lines?.at(-1) };
}
