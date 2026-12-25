import { useState, type ComponentRef, type ReactNode, type Ref } from "react";
import type { TextLayoutEvent, TextProps, View, ViewProps } from "react-native";

/** Where one line of a text sits inside the view around it. */
export interface Line {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What the measuring needs: spread `container` on the view around the text, `text` on the text. */
export interface TextLines {
  /** `undefined` until they are measured. */
  readonly lines: ReadonlyArray<Line> | undefined;
  readonly container: Pick<ViewProps, "onLayout"> & {
    readonly ref?: Ref<ComponentRef<typeof View>>;
  };
  readonly text: Pick<TextProps, "onTextLayout">;
}

/**
 * The lines of a text, for a drawing that follows them, such as the line through a homework that is
 * done. The phones report their lines; the web measures them (useTextLines.web.ts), again for other
 * `words`.
 */
export function useTextLines(_words?: ReactNode): TextLines {
  const [lines, setLines] = useState<ReadonlyArray<Line> | undefined>(undefined);

  return {
    lines,
    container: {},
    text: {
      onTextLayout: ({ nativeEvent }: TextLayoutEvent) =>
        setLines(
          nativeEvent.lines.map(({ x, y, width, height, text, capHeight }) => ({
            x,
            y,
            // The phones count the spaces a line breaks at, which nobody sees.
            width: width - (text.length - text.trimEnd().length) * capHeight * space,
            height,
          })),
        ),
    },
  };
}

/** The width of Nunito's space, in capital heights. */
const space = 0.35;
