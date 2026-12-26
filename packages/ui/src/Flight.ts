// A sticker's way from its place on a page into a sheet and back. Its place is empty exactly while
// this says it is away, so whatever ends a flight ends here, at home.
export * as Flight from "./Flight.ts";

/** Where a sticker is on the screen: its upper left corner and how large it is, in points. */
export interface Spot {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** One tap's flight, there and back. A second tap on the same sticker is another one. */
export interface Trip {
  /** The place it leaves. */
  readonly id: string;
  readonly from: Spot;
}

export type State =
  | { readonly at: "home" }
  /** Tapped, and still in its place until the sheet comes, which may be laid out before that. */
  | { readonly at: "waiting"; readonly trip: Trip; readonly to: Spot | undefined }
  /** On its way into the sheet, which says where to once it is laid out. */
  | { readonly at: "out"; readonly trip: Trip; readonly to: Spot | undefined }
  /** In the sheet, which shows it there while it rests. */
  | { readonly at: "sheet"; readonly trip: Trip; readonly to: Spot }
  /** On its way home, from where the sheet let it go and as fast as the sheet moved, in points a second. */
  | {
      readonly at: "back";
      readonly trip: Trip;
      readonly from: Spot;
      readonly to: Spot;
      readonly speed: number;
    };

/** What happens to a trip. */
export type Event =
  /** The system begins to show the sheet. */
  | { readonly is: "opening" }
  | { readonly is: "laidOut"; readonly to: Spot }
  | { readonly is: "landed" }
  /**
   * The sheet closes: from where it rests, unless a finger let it go further down. Without `to` there
   * is no place to fly to any more, and the sheet takes its own sticker down with it.
   */
  | {
      readonly is: "closing";
      readonly from?: Spot | undefined;
      readonly to: Spot | undefined;
      readonly speed?: number;
    }
  | { readonly is: "arrived" }
  /** The sheet is gone, however that came about. */
  | { readonly is: "gone" };

export const home: State = { at: "home" };

/** A tap's sticker waits for its sheet. Any other one is home at once. */
export const start = (trip: Trip): State => ({ at: "waiting", trip, to: undefined });

/** Whether the sticker of the place `id` has left it. */
export const isAway = (state: State, id: string) =>
  state.at !== "home" && state.at !== "waiting" && state.trip.id === id;

/** Whether the trip's sticker is in the sheet or on its way there, so that closing it sends it home. */
export const isInSheet = (state: State, trip: Trip | undefined) =>
  (state.at === "out" || state.at === "sheet") && state.trip === trip;

/**
 * The state after `event`. One of another trip, such as the late end of the sheet before, changes
 * nothing, and neither does one that doesn't fit the state.
 */
export const next = (state: State, trip: Trip, event: Event): State => {
  if (state.at === "home" || state.trip !== trip) return state;

  switch (event.is) {
    case "opening":
      return state.at === "waiting" ? { ...state, at: "out" } : state;
    case "laidOut":
      return state.at === "back" ? state : { ...state, to: event.to };
    case "landed":
      return state.at === "out" && state.to !== undefined
        ? { at: "sheet", trip, to: state.to }
        : state;
    case "closing": {
      if (state.at === "back") return state;

      if (state.at === "waiting" || state.to === undefined || event.to === undefined) return home;

      const { from = state.to, to, speed = 0 } = event;

      return { at: "back", trip, from, to, speed };
    }

    case "arrived":
      return state.at === "back" ? home : state;
    case "gone":
      return state.at === "back" ? state : home;
  }
};

/** The sticker leans to the left on its way out, most of all halfway, by this many degrees. */
export const lean = (way: number) => {
  "worklet";

  return Math.sin(Math.min(1, Math.max(0, way)) * Math.PI) * -16;
};
