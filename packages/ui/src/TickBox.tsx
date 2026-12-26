import { StyleSheet, View } from "react-native";

import { Checkable } from "./Checkable.tsx";
import { Tokens } from "./Tokens.ts";
import type { KeptFocus } from "./useKeptFocus.ts";
import { useChanged } from "./useChanged.ts";
import { Vector } from "./Vector.tsx";
import { Wipe } from "./Wipe.tsx";

export interface TickBoxProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** What a screen reader says for the box, such as the homework's title. */
  readonly label: string;
  /** The pen's colour, white on the homework panel's blue. */
  readonly color: string;
  readonly size?: number;
  /** The touch area takes the whole height of the row it stands in, such as a homework's. */
  readonly fills?: boolean;
  /**
   * `useKeptFocus` of the box's item, when a list may move it, such as a homework card. A box the
   * keyboard reached then keeps the focus when the list moves it.
   */
  readonly kept?: KeptFocus["control"];
}

/**
 * A box drawn by hand, ticked with one pen stroke that draws itself (brand direction D's "done by
 * you"). The touch area is the larger platform minimum around it, without taking more room.
 */
export function TickBox({
  checked,
  onChange,
  label,
  color,
  size = 30,
  fills = false,
  kept,
}: TickBoxProps) {
  const past = -(Tokens.layout.minTarget - size) / 2;

  return (
    <Checkable
      kind="checkbox"
      checked={checked}
      label={label}
      kept={kept}
      onPress={() => onChange(!checked)}
      // The target itself is larger, as react-native-web ignores `hitSlop`.
      style={() => [
        styles.box,
        { marginHorizontal: past },
        fills ? styles.fills : { height: Tokens.layout.minTarget, marginVertical: past },
      ]}
    >
      <BoxDrawing checked={checked} color={color} size={size} />
    </Checkable>
  );
}

export interface BoxDrawingProps extends Pick<TickBoxProps, "checked" | "color"> {
  readonly size: number;
  /** The tick's own colour, where it differs from the box's. */
  readonly tickColor?: string;
}

/** The box, whose tick draws itself when it is checked. For a control of its own, such as a large one. */
export function BoxDrawing({ checked, color, size, tickColor = color }: BoxDrawingProps) {
  // A box that scrolls into view ticked was not ticked just now.
  const drawn = useChanged(checked);

  return (
    <View style={{ width: size, height: size }}>
      <Vector width={size} height={size} viewBox="0 0 32 32" paths={[box(color)]} />
      {checked ? (
        <View style={StyleSheet.absoluteFill}>
          <Wipe width={size} height={size} delay={0} duration={drawn ? 350 : 0}>
            <Vector width={size} height={size} viewBox="0 0 32 32" paths={[tick(tickColor)]} />
          </Wipe>
        </View>
      ) : null}
    </View>
  );
}

/** The box with its tick, drawn and not pressable, as a picture of something done. */
export function TickedBox({ color, size = 30 }: Pick<TickBoxProps, "color" | "size">) {
  return (
    <Vector width={size} height={size} viewBox="0 0 32 32" paths={[box(color), tick(color)]} />
  );
}

// A square with slightly uneven sides, and a tick whose long stroke leaves the box at the top.
const box = (color: string) => ({
  d: "M4.5 5.2C10 4 21 4.6 27.2 4.4C27.8 11 27.3 20 27.9 27.2C20.5 27.9 11 27.3 4.2 27.8C3.6 20.5 4.9 12 4.5 5.2Z",
  stroke: color,
  strokeWidth: 2.2,
});

const tick = (color: string) => ({
  d: "M8 16.5C10.5 18.5 12 20.5 13.5 23.5C16.5 16 21 10 28 5",
  stroke: color,
  strokeWidth: 3.2,
});

const styles = StyleSheet.create({
  box: {
    width: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  fills: { alignSelf: "stretch" },
});
