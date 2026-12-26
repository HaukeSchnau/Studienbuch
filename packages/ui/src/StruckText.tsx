import { StyleSheet, View } from "react-native";

import { Text, type TextProps } from "./Text.tsx";
import { useChanged } from "./useChanged.ts";
import { useTextLines } from "./useTextLines.ts";
import { Wipe } from "./Wipe.tsx";

export interface StruckTextProps extends Omit<TextProps, "onTextLayout"> {
  readonly struck: boolean;
  /** The pen's colour. */
  readonly pen: string;
  /** The line's thickness, for a title larger than a row's. */
  readonly thickness?: number;
}

/**
 * Text that a pen strikes through line by line when it is done. Struck before it came into view, it
 * simply is. The line is a drawing: whoever shows it says the state in a control's words too.
 */
export function StruckText({ struck, pen, thickness = 2.5, ...props }: StruckTextProps) {
  const { lines = [], container, text } = useTextLines(props.children);
  const drawn = useChanged(struck);
  const perLine = Math.min(line, longest / lines.length);

  return (
    <View {...container}>
      <Text {...props} {...text} />
      {struck
        ? lines.map(({ x, y, width, height }, index) => (
            <Wipe
              key={y}
              width={width}
              height={thickness}
              delay={drawn ? 80 + index * perLine : 0}
              duration={drawn ? perLine : 0}
              style={[styles.line, { left: x, top: y + height * 0.52 }]}
            >
              <View
                style={{ height: thickness, borderRadius: thickness / 2, backgroundColor: pen }}
              />
            </Wipe>
          ))
        : null}
    </View>
  );
}

/** Milliseconds the pen takes for one line, and for a long text at most. */
const line = 280;
const longest = 560;

const styles = StyleSheet.create({
  line: { position: "absolute", transform: [{ rotate: "-0.6deg" }] },
});
