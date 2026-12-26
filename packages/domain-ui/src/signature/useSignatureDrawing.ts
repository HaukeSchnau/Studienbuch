import { Signature } from "@stu/core";
import { Frame } from "@stu/ui/Frame";
import { type Corner, touchCorner, touchPoint } from "@stu/ui/touch-point";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useReducer, useRef } from "react";
import type { GestureResponderEvent, LayoutChangeEvent } from "react-native";

import { SignatureSteps } from "./SignatureSteps.ts";

const { Step } = SignatureSteps;

export type SignatureDrawing = ReturnType<typeof useSignatureDrawing>;

/**
 * What someone draws on a field of any size. It lives as long as the component that calls this, so call it
 * above everything that changes with the page's width. A drawing nobody saved is kept nowhere. Spread `pad`
 * onto the view that is drawn on, whose children take no touches. One finger draws at a time, and a palm
 * beside it draws nothing. `room` is the most characters the stored strokes may take.
 */
export function useSignatureDrawing(room: number) {
  const most = Signature.strokesIn(room);

  const [drawn, step] = useReducer(SignatureSteps.next, SignatureSteps.nothing);

  const { strokes, on, field, place, pen } = drawn;
  const { width, height } = Frame.useFrame();

  // The finger, pen or mouse that draws, and where the field's corner lay as it came down.
  const finger = useRef<
    { readonly identifier: string | number; readonly corner: Corner } | undefined
  >(undefined);

  /** Where the finger is, if this event is about it. */
  const touched = ({ nativeEvent }: GestureResponderEvent) => {
    const { current } = finger;

    const touch = nativeEvent.changedTouches.find(
      ({ identifier }) => identifier === current?.identifier,
    );

    return current === undefined || touch === undefined
      ? undefined
      : { at: touchPoint(touch, current.corner), page: { width, height }, most };
  };

  return {
    /** The drawing as path data, on the part of its first field that `viewBox` shows. */
    path: strokes.map(Signature.path).join(""),
    viewBox:
      field === undefined
        ? "0 0 1 1"
        : [-place.x, -place.y, field.width, field.height]
            .map((value) => String(value / place.scale))
            .join(" "),
    /** How many of the path's units a point on the screen is. */
    unit: 1 / place.scale,
    /** Where the pen last was, in points of the field. */
    tip: Arr.last(strokes).pipe(
      Option.flatMap(Arr.last),
      Option.map(Signature.placed(place)),
      Option.getOrUndefined,
    ),
    /** The field has little height, as on a small phone. */
    low: field !== undefined && field.height < 200,
    /** A finger is on the field. */
    held: pen !== undefined,
    /** The drawing as it is stored. `None` until there is a stroke. */
    signature: () =>
      on === undefined
        ? Option.none()
        : Signature.fromPoints(
            strokes.map((stroke) =>
              stroke.map(Signature.placed(Signature.fit(strokes, on, Signature.boxField))),
            ),
            room,
          ),
    empty: strokes.length === 0,
    clear: () => step(Step.Cleared()),
    pad: {
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => step(Step.Laid(nativeEvent.layout)),
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderStart: (event: GestureResponderEvent) => {
        if (finger.current !== undefined) return;

        finger.current = { identifier: event.nativeEvent.identifier, corner: touchCorner(event) };

        const touch = touched(event);

        if (touch !== undefined) step(Step.Touched(touch));
      },
      onResponderMove: (event: GestureResponderEvent) => {
        const touch = touched(event);

        if (touch !== undefined) step(Step.Moved(touch));
      },
      onResponderEnd: (event: GestureResponderEvent) => {
        const touch = touched(event);

        if (touch === undefined) return;

        finger.current = undefined;
        step(Step.Lifted(touch));
      },
      onResponderTerminate: () => {
        finger.current = undefined;
        step(Step.Stopped());
      },
    },
  };
}
