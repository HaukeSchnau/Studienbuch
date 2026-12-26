/**
 * What happens to a drawing on its field, one step after the other, as pure functions. So no touch meets the
 * field or the stroke of an older render, and a test can walk through every order of steps.
 */
import { Signature } from "@stu/core";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";

export * as SignatureSteps from "./SignatureSteps.ts";

/** How large the page is that the field lies on. */
export interface Page {
  readonly width: number;
  readonly height: number;
}

/**
 * What is drawn, in points of the field it was begun on. The drawing itself never changes with the field:
 * folding, turning and back again only change its `place`.
 */
export interface Drawn {
  readonly strokes: ReadonlyArray<ReadonlyArray<Signature.Point>>;
  /** The field the strokes are measured on. `undefined` until the first layout. */
  readonly on: Signature.Field | undefined;
  /** The field as it is now, and where the drawing lies on it. */
  readonly field: Signature.Field | undefined;
  readonly place: Signature.Place;
  /**
   * The finger that draws, from its touch until it lets go. A page that changes under it lays the field
   * elsewhere, so that ends the stroke too, and the next touch starts a new one.
   */
  readonly pen:
    | {
        readonly page: Page;
        /** Whether it draws a line now. Off the field it lifts, and coming back starts a new one. */
        readonly down: boolean;
      }
    | undefined;
}

const asDrawn: Signature.Place = { scale: 1, x: 0, y: 0 };

export const nothing: Drawn = {
  strokes: [],
  on: undefined,
  field: undefined,
  place: asDrawn,
  pen: undefined,
};

interface Touch {
  /** In points from the field's corner. */
  readonly at: Signature.Point;
  readonly page: Page;
  /** How many strokes the field takes. */
  readonly most: number;
}

export type Step = Data.TaggedEnum<{
  /** The field has its size, for the first time or a new one. */
  Laid: { readonly width: number; readonly height: number };
  Touched: Touch;
  Moved: Touch;
  Lifted: Touch;
  /** The system took the finger away. */
  Stopped: {};
  Cleared: {};
}>;

export const Step = Data.taggedEnum<Step>();

/** From the line to the field's lower edge, for the ends that hang below it and the name. */
export const belowLine = 52;

/** A tenth of a point, so the path holds no long fractions. */
const tenth = (value: number) => Math.round(value * 10) / 10;

const moved = (drawn: Drawn, { at, page, most }: Touch): Drawn => {
  const { pen, field, strokes, place } = drawn;

  if (pen === undefined) return drawn;

  if (pen.page.width !== page.width || pen.page.height !== page.height) {
    return { ...drawn, pen: undefined };
  }

  if (field === undefined) return drawn;

  const inside = at.x >= 0 && at.y >= 0 && at.x <= field.width && at.y <= field.height;

  if (!inside || (!pen.down && strokes.length >= most)) {
    return { ...drawn, pen: { ...pen, down: false } };
  }

  const point = {
    x: tenth((at.x - place.x) / place.scale),
    y: tenth((at.y - place.y) / place.scale),
  };

  return {
    ...drawn,
    pen: { ...pen, down: true },
    strokes: Arr.match(pen.down ? strokes : [], {
      onEmpty: () => [...strokes, [point]],
      onNonEmpty: (some) => [...Arr.initNonEmpty(some), [...Arr.lastNonEmpty(some), point]],
    }),
  };
};

const laid = (drawn: Drawn, { width, height }: Page): Drawn => {
  const { field: was, on, strokes } = drawn;

  if (width === 0 || (width === was?.width && height === was.height)) return drawn;

  const field = { width, height, line: height - belowLine };
  // A finger can come before the first layout. Later, a new size means that the field moved under it.
  const pen = was === undefined ? drawn.pen : undefined;

  return on === undefined || strokes.length === 0
    ? { strokes: [], on: field, field, place: asDrawn, pen }
    : { ...drawn, field, place: Signature.fit(strokes, on, field), pen };
};

/** The drawing after `step`. */
export const next = (drawn: Drawn, step: Step): Drawn =>
  Step.$match(step, {
    Laid: (size) => laid(drawn, size),
    Touched: (touch) => moved({ ...drawn, pen: { page: touch.page, down: false } }, touch),
    Moved: (touch) => moved(drawn, touch),
    // Letting go ends a stroke and never starts one.
    Lifted: (touch) => ({
      ...(drawn.pen?.down === true ? moved(drawn, touch) : drawn),
      pen: undefined,
    }),
    Stopped: () => ({ ...drawn, pen: undefined }),
    Cleared: () => ({ ...nothing, on: drawn.field, field: drawn.field }),
  });
