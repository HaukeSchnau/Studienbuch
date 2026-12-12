import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

const runtime = Atom.runtime(Layer.empty);

const ticks = Stream.make(1, 2, 3);

const check = () => Effect.succeed(true);

function load() {
  return Effect.promise(() => import("./atoms.ts"));
}

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: an effect
export const one = Atom.make(Effect.succeed(1));

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a stream held in a const
export const ticking = Atom.make(ticks);

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a read that returns an effect
export const read = Atom.make(() => Effect.map(check(), Boolean));

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a block that returns a generator
export const gen = Atom.make(() => {
  const n = 1;

  return Effect.gen(function* () {
    return yield* Effect.succeed(n);
  });
});

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: the file's own function's effect
export const loaded = Atom.make(load()).pipe(Atom.keepAlive);

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a pipe with an `Effect` step
export const piped = Atom.make(check().pipe(Effect.timed));

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a function atom
export const press = Atom.fn(() => Effect.void);

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a pull
export const pulled = Atom.pull(ticks);

// No directive: plain values and reads that return plain values.
export const two = Atom.make(2);

export const doubled = Atom.make(() => [2, 3].length);

export const sync = Atom.fnSync((n: number) => n + 1);

// No directive: the same effects, made with a runtime.
export const viaRuntime = runtime.atom(Effect.succeed(1));

export const readViaRuntime = runtime.atom(() => Effect.map(check(), Boolean));

export const pressViaRuntime = runtime.fn(() => Effect.void);

export const pulledViaRuntime = runtime.pull(ticks);

/** Another module's effect, as far as this fixture sees it: an untyped import. */
declare const Replay: { readonly run: unknown };

// oxlint-disable-next-line studienbuch/effect-atoms-need-a-runtime -- fixture: a value from another module may be an effect
export const replay = Atom.make(Replay.run);

// No directive: a family's key, and a value from one of Effect's data modules.
export const keyed = Atom.family((key: string) => Atom.make(key));

export const nothing = Atom.make(Option.none());

export const either = Atom.make(Math.random() > 0.5 ? "a" : "b");
