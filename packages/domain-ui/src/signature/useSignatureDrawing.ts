import { Signature } from "@stu/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useRef, useState } from "react";
import type { GestureResponderEvent, LayoutChangeEvent } from "react-native";

/** The finger, pen or mouse that draws, and where the pad's corner lies on its page. */
interface Pen {
  readonly identifier: string | number;
  readonly left: number;
  readonly top: number;
}

export type SignatureDrawing = ReturnType<typeof useSignatureDrawing>;

/**
 * What someone draws on a signature pad, in `Signature.box`'s units. It lives as long as the pad
 * shows, so a drawing nobody saved is kept nowhere. Spread `pad` onto the view that is drawn on,
 * whose children take no touches. One finger draws at a time, and a palm beside it draws nothing.
 */
export function useSignatureDrawing() {
  const [strokes, setStrokes] = useState<ReadonlyArray<ReadonlyArray<Signature.Point>>>([]);
  const [width, setWidth] = useState(0);
  const pen = useRef<Pen | undefined>(undefined);

  /** Where the pen is now. The page's coordinates stay right once it leaves the pad. */
  const pointOf = (event: GestureResponderEvent) => {
    const held = pen.current;

    const touch = event.nativeEvent.changedTouches.find(
      (each) => each.identifier === held?.identifier,
    );

    if (held === undefined || touch === undefined || width === 0) return Option.none();

    const scale = Signature.box.width / width;

    return Option.some<Signature.Point>({
      x: (touch.pageX - held.left) * scale,
      y: (touch.pageY - held.top) * scale,
    });
  };

  return {
    /** The drawing as path data, for `SignatureView`. */
    path: strokes.map(Signature.path).join(""),
    /** The drawing as it is stored. `None` until there is a stroke. */
    signature: () => Signature.fromPoints(strokes, Signature.box),
    empty: strokes.length === 0,
    clear: () => setStrokes([]),
    pad: {
      onLayout: (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderStart: (event: GestureResponderEvent) => {
        const { identifier, pageX, pageY, locationX, locationY } = event.nativeEvent;

        if (pen.current !== undefined || strokes.length >= Signature.maxStrokes) return;

        pen.current = { identifier, left: pageX - locationX, top: pageY - locationY };
        Option.map(pointOf(event), (point) => setStrokes((drawn) => [...drawn, [point]]));
      },
      onResponderMove: (event: GestureResponderEvent) => {
        Option.map(pointOf(event), (point) =>
          setStrokes((drawn) =>
            Arr.match(drawn, {
              onEmpty: () => drawn,
              onNonEmpty: (some) => [...Arr.initNonEmpty(some), [...Arr.lastNonEmpty(some), point]],
            }),
          ),
        );
      },
      onResponderEnd: (event: GestureResponderEvent) => {
        if (Option.isSome(pointOf(event))) pen.current = undefined;
      },
      onResponderTerminate: () => {
        pen.current = undefined;
      },
    },
  };
}
