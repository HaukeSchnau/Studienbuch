import { Signature } from "@stu/core";
import * as Arr from "effect/Array";
import { useRef, useState } from "react";
import type { GestureResponderEvent, LayoutChangeEvent } from "react-native";

/** The finger, pen or mouse that draws, and where the pad's corner lies on its page. */
interface Pen {
  readonly identifier: string | number;
  readonly left: number;
  readonly top: number;
  /** Whether it draws a line now. Off the pad it lifts, and coming back starts a new one. */
  readonly down: boolean;
}

const onPad = ({ x, y }: Signature.Point) =>
  x >= 0 && y >= 0 && x <= Signature.box.width && y <= Signature.box.height;

export type SignatureDrawing = ReturnType<typeof useSignatureDrawing>;

/**
 * What someone draws on a signature pad, in `Signature.box`'s units. It lives as long as the pad
 * shows, so a drawing nobody saved is kept nowhere. Spread `pad` onto the view that is drawn on,
 * whose children take no touches. One finger draws at a time, and a palm beside it draws nothing.
 * `room` is the most characters the stored strokes may take.
 */
export function useSignatureDrawing(room: number) {
  const [strokes, setStrokes] = useState<ReadonlyArray<ReadonlyArray<Signature.Point>>>([]);
  const [width, setWidth] = useState(0);
  const pen = useRef<Pen | undefined>(undefined);

  /** Draws to where the pen is now. The page's coordinates stay right once it leaves the pad. */
  const draw = (event: GestureResponderEvent) => {
    const held = pen.current;

    const touch = event.nativeEvent.changedTouches.find(
      (each) => each.identifier === held?.identifier,
    );

    if (held === undefined || touch === undefined || width === 0) return;

    const scale = Signature.box.width / width;
    const point = { x: (touch.pageX - held.left) * scale, y: (touch.pageY - held.top) * scale };
    const down = onPad(point) && (held.down || strokes.length < Signature.maxStrokes);

    pen.current = { ...held, down };

    if (!down) return;

    setStrokes((drawn) =>
      Arr.match(held.down ? drawn : [], {
        onEmpty: () => [...drawn, [point]],
        onNonEmpty: (some) => [...Arr.initNonEmpty(some), [...Arr.lastNonEmpty(some), point]],
      }),
    );
  };

  return {
    /** The drawing as path data, for `SignatureView`. */
    path: strokes.map(Signature.path).join(""),
    /** The drawing as it is stored. `None` until there is a stroke. */
    signature: () => Signature.fromPoints(strokes, room),
    empty: strokes.length === 0,
    clear: () => {
      pen.current = undefined;
      setStrokes([]);
    },
    pad: {
      onLayout: (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderStart: (event: GestureResponderEvent) => {
        const { identifier, pageX, pageY, locationX, locationY } = event.nativeEvent;

        if (pen.current !== undefined) return;

        pen.current = { identifier, left: pageX - locationX, top: pageY - locationY, down: false };
        draw(event);
      },
      onResponderMove: draw,
      onResponderEnd: (event: GestureResponderEvent) => {
        const { changedTouches } = event.nativeEvent;

        draw(event);

        if (changedTouches.some(({ identifier }) => identifier === pen.current?.identifier)) {
          pen.current = undefined;
        }
      },
      onResponderTerminate: () => {
        pen.current = undefined;
      },
    },
  };
}
