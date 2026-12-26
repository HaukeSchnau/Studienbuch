import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Glide } from "@stu/ui/Glide";
import { Link } from "@stu/ui/Link";
import { Theme } from "@stu/ui/Theme";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useArrived } from "@stu/ui/useArrived";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { Vector } from "@stu/ui/Vector";
import { type ComponentRef, type ReactNode, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { StatusArt } from "../status/StatusArt.ts";
import { SignatureSteps } from "./SignatureSteps.ts";
import type { SignatureDrawing } from "./useSignatureDrawing.ts";

declare module "react-native" {
  interface ViewStyle {
    /** The browser's `touch-action`, as Expo declares it: `none` leaves every touch to the app. */
    touchAction?: string;
  }
}

export interface SignatureFieldProps {
  readonly drawing: SignatureDrawing;
  /** Under the line, as on the slip: "Eltern", or the course, such as "Deutsch". */
  readonly name: string;
  /** Points it is high at least. It takes all the height its parent has left. */
  readonly least: number;
  /** Where the line was in the window as it was tapped, to grow from there. */
  readonly from?: number | undefined;
}

/**
 * The line of a slip, grown into a field to sign on: the pencil lies on the line until a finger takes it.
 * On the phones, put it outside every scroll view, which would cut fast strokes short.
 */
export function SignatureField({ drawing, name, least, from }: SignatureFieldProps) {
  const { color } = Theme.useTheme();
  const grown = useGrownFrom(from);
  const { tip, held, empty } = drawing;

  return (
    <View style={styles.around}>
      <View
        ref={grown.ref}
        accessible
        role="img"
        aria-label={`Feld zum Unterschreiben, ${empty ? "noch leer" : "mit Zeichnung"}`}
        style={[styles.pad, { minHeight: least }]}
        {...drawing.pad}
        onLayout={(event) => {
          drawing.pad.onLayout(event);
          grown.onLayout();
        }}
      >
        {grown.by === undefined ? null : (
          <Grown by={grown.by}>
            <View style={[styles.line, { backgroundColor: color.paperInk }]} />
            <Text
              variant="headline"
              weight="black"
              numberOfLines={1}
              style={[styles.name, { color: color.paperInk }]}
            >
              {name}
            </Text>
            {tip === undefined ? (
              <View style={styles.pencil}>
                <Drawing xml={StatusArt.pencil} size={pencil} />
              </View>
            ) : null}
          </Grown>
        )}
        {empty ? (
          <View
            pointerEvents="none"
            style={[styles.hint, drawing.low ? styles.besidePencil : null]}
          >
            {/* Once the line has got there. */}
            <Arrive from="here" delay={from === undefined ? 0 : 320} duration={180}>
              <Text variant="headline" weight="heavy" style={{ color: color.paperSoft }}>
                Hier unterschreiben
              </Text>
            </Arrive>
          </View>
        ) : null}
        <Vector
          width="100%"
          height="100%"
          viewBox={drawing.viewBox}
          paths={
            empty
              ? []
              : [
                  {
                    d: drawing.path,
                    stroke: color.paperInk,
                    strokeWidth: thick * drawing.unit,
                  },
                ]
          }
          style={styles.ink}
        />
        {tip === undefined ? null : (
          <View
            pointerEvents="none"
            style={[
              styles.pen,
              { transform: [{ translateX: tip.x - 4 }, { translateY: tip.y - pencil }] },
              held ? null : styles.resting,
            ]}
          >
            <Drawing xml={StatusArt.pencil} size={pencil} />
          </View>
        )}
      </View>
      {/* It keeps its room, so the field doesn't change its size under the first stroke. */}
      <View aria-hidden={empty} style={[styles.clear, empty ? styles.unseen : null]}>
        <Link
          label="Zeichnung löschen"
          variant="callout"
          disabled={empty}
          onPress={drawing.clear}
        />
      </View>
    </View>
  );
}

/** What stands on the line, on its way from where the line was. */
function Grown({ by, children }: { readonly by: number; readonly children: ReactNode }) {
  const there = useArrived(by !== 0);

  return (
    <Glide y={there ? 0 : by} spring="sheetOpen" style={styles.grown}>
      {children}
    </Glide>
  );
}

/**
 * How far above or below its place the line was as it was tapped, once the field has its place in the
 * window. 0 where it wasn't tapped on a page, as after a reload, and with reduced motion.
 */
export function useGrownFrom(from: number | undefined) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const [by, setBy] = useState(from === undefined ? 0 : undefined);

  return {
    ref,
    by: still ? 0 : by,
    onLayout: () => {
      if (by !== undefined || from === undefined || ref.current === null) return;

      const { bottom } = ref.current.getBoundingClientRect();

      setBy(from - (bottom - SignatureSteps.belowLine));
    },
  };
}

const pencil = 50;

/** Points the drawn line is wide. */
const thick = 4.5;

const styles = StyleSheet.create({
  around: { flexGrow: 1 },
  // Clear of the screen's edge, where Android takes a stroke for the way back.
  pad: {
    flexGrow: 1,
    marginHorizontal: Tokens.space.lg,
    cursor: "pointer",
    touchAction: "none",
    userSelect: "none",
  },
  // The phones measure a touch from the view it hit, so nothing on the pad may take one.
  grown: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: SignatureSteps.belowLine,
    pointerEvents: "none",
  },
  line: {
    position: "absolute",
    left: Tokens.space.sm,
    right: Tokens.space.sm,
    top: 0,
    height: Tokens.space.xxs,
    opacity: 0.65,
  },
  name: { textAlign: "center", marginTop: Tokens.space.xs },
  pencil: { position: "absolute", left: Tokens.space.sm, top: -pencil, pointerEvents: "none" },
  hint: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: SignatureSteps.belowLine,
    alignItems: "center",
    justifyContent: "center",
  },
  besidePencil: { left: pencil + Tokens.space.md },
  ink: { position: "absolute", left: 0, top: 0 },
  pen: { position: "absolute", left: 0, top: 0 },
  resting: { opacity: 0.25 },
  clear: {
    flexDirection: "row",
    justifyContent: "flex-end",
    minHeight: Tokens.layout.minTarget,
    marginHorizontal: Tokens.space.xl,
  },
  unseen: { opacity: 0 },
});
