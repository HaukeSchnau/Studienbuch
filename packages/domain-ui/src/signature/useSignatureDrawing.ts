import { Signature } from "@stu/core";
import { Frame } from "@stu/ui/Frame";
import { type Corner, touchCorner, touchPoint } from "@stu/ui/touch-point";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useRef, useState } from "react";
import type { GestureResponderEvent, LayoutChangeEvent } from "react-native";

/** The finger, pen or mouse that draws, and where the field's corner lay as it came down. */
interface Pen {
  readonly identifier: string | number;
  readonly corner: Corner;
  /**
   * The page as it came down. A page that changes lays the field elsewhere, if only by its corner, so it ends
   * the stroke, and the next touch starts a new one.
   */
  readonly page: Frame.Frame;
  /** Whether it draws a line now. Off the field it lifts, and coming back starts a new one. */
  readonly down: boolean;
}

/**
 * What is drawn, in points of the field it was begun on. The drawing itself never changes with the field:
 * folding, turning and back again only change its `place`.
 */
interface Drawn {
  readonly strokes: ReadonlyArray<ReadonlyArray<Signature.Point>>;
  /** The field the strokes are measured on. `undefined` until the first layout. */
  readonly on: Signature.Field | undefined;
  /** The field as it is now, and where the drawing lies on it. */
  readonly field: Signature.Field | undefined;
  readonly place: Signature.Place;
}

const asDrawn: Signature.Place = { scale: 1, x: 0, y: 0 };

const nothing: Drawn = { strokes: [], on: undefined, field: undefined, place: asDrawn };

/** From the line to the field's lower edge, for the ends that hang below it and the name. */
export const belowLine = 52;

/** A tenth of a point, so the path holds no long fractions. */
const tenth = (value: number) => Math.round(value * 10) / 10;

export type SignatureDrawing = ReturnType<typeof useSignatureDrawing>;

/**
 * What someone draws on a field of any size. It lives as long as the component that calls this, so call it
 * above everything that changes with the page's width. A drawing nobody saved is kept nowhere. Spread `pad`
 * onto the view that is drawn on, whose children take no touches. One finger draws at a time, and a palm
 * beside it draws nothing. `room` is the most characters the stored strokes may take.
 */
export function useSignatureDrawing(room: number) {
  const [drawn, setDrawn] = useState(nothing);
  const [held, setHeld] = useState(false);
  const pen = useRef<Pen | undefined>(undefined);
  // What the last layout said, because a touch can come before the render that follows it.
  const size = useRef<Signature.Field | undefined>(undefined);
  const { strokes, on, field, place } = drawn;
  const page = Frame.useFrame();

  /** Draws to where the pen is now. */
  const draw = (event: GestureResponderEvent) => {
    const holds = pen.current;

    const touch = event.nativeEvent.changedTouches.find(
      (each) => each.identifier === holds?.identifier,
    );

    const now = size.current;

    if (holds === undefined || touch === undefined || now === undefined) return;

    if (holds.page.width !== page.width || holds.page.height !== page.height) return;

    const at = touchPoint(touch, holds.corner);
    const inside = at.x >= 0 && at.y >= 0 && at.x <= now.width && at.y <= now.height;
    const down = inside && (holds.down || strokes.length < Signature.strokesIn(room));

    pen.current = { ...holds, down };

    if (!down) return;

    setDrawn(({ strokes: drawnYet, ...rest }) => {
      const point = {
        x: tenth((at.x - rest.place.x) / rest.place.scale),
        y: tenth((at.y - rest.place.y) / rest.place.scale),
      };

      return {
        ...rest,
        strokes: Arr.match(holds.down ? drawnYet : [], {
          onEmpty: () => [...drawnYet, [point]],
          onNonEmpty: (some) => [...Arr.initNonEmpty(some), [...Arr.lastNonEmpty(some), point]],
        }),
      };
    });
  };

  const lift = () => {
    pen.current = undefined;
    setHeld(false);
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
    held,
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
    clear: () => {
      lift();
      setDrawn((now) => ({ ...now, strokes: [], on: now.field, place: asDrawn }));
    },
    pad: {
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
        const { width, height } = nativeEvent.layout;
        const next = { width, height, line: height - belowLine };

        if (width === 0 || (width === size.current?.width && height === size.current.height))
          return;

        size.current = next;

        // The field changed under the finger, as when the window does.
        lift();

        setDrawn((now) =>
          now.on === undefined || now.strokes.length === 0
            ? { strokes: [], on: next, field: next, place: asDrawn }
            : { ...now, field: next, place: Signature.fit(now.strokes, now.on, next) },
        );
      },
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderStart: (event: GestureResponderEvent) => {
        if (pen.current !== undefined) return;

        const { identifier } = event.nativeEvent;

        pen.current = { identifier, corner: touchCorner(event), page, down: false };
        setHeld(true);
        draw(event);
      },
      onResponderMove: draw,
      onResponderEnd: (event: GestureResponderEvent) => {
        const { changedTouches } = event.nativeEvent;

        draw(event);

        if (changedTouches.some(({ identifier }) => identifier === pen.current?.identifier)) lift();
      },
      onResponderTerminate: lift,
    },
  };
}
