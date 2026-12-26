import { Homework, type Notebook } from "@stu/core";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import type { Attachments } from "@stu/sync";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { PhotoDrafts } from "../../infra/photos/PhotoDrafts.ts";
import { Photos } from "../../infra/photos/Photos.ts";
import { Picture } from "../../infra/photos/Picture.ts";
import { layer as platform } from "../../infra/photos/platform.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";

// The photos on homework: choosing one, those that wait in the sheet's draft, and each photo's
// picture for a screen. A photo is sealed the moment it is chosen, so what the draft holds is what
// goes out later, and its picture lives in memory only.

export * as HomeworkPhotos from "./HomeworkPhotos.ts";

const runtime = Atom.family((accountId: string) =>
  Atom.runtime(platform.pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

/** A sheet's draft of an account, by its `HomeworkInput.draftKey`. */
export interface Draft {
  readonly accountId: string;
  readonly draft: string;
}

/** The photos in a sheet's draft, in the order they were chosen. */
export const drafted = Atom.family(({ accountId, draft }: Draft) =>
  SyncQuery.family(runtime(accountId), PhotoDrafts.query)(draft),
);

/**
 * What the work on the chosen photos of one place has come to. Each photo has a number, in the order
 * they were chosen, so a press can tell those before it from those of a sheet opened again since.
 */
interface Work {
  /** The next photo's number. */
  readonly next: number;
  /** Every photo with a number below this went with "Verwerfen", whatever becomes of it. */
  readonly dropped: number;
  /** Chosen and not there yet. */
  readonly running: ReadonlySet<number>;
  /** Those that didn't make it, each with its error's tag. */
  readonly failed: ReadonlyMap<number, string>;
  /** Those that are in the draft, by their blob. */
  readonly landed: ReadonlyMap<string, number>;
  /** What the last one failed with, until the next is chosen or the student has left it behind. */
  readonly problem: Option.Option<string>;
}

const nothing: Work = {
  next: 0,
  dropped: 0,
  running: new Set(),
  failed: new Map(),
  landed: new Map(),
  problem: Option.none(),
};

// Kept while the account's screens come and go: a sheet that closes leaves the work running.
const work = Atom.family((_place: { readonly accountId: string; readonly place: string }) =>
  Atom.keepAlive(Atom.make(nothing)),
);

/** Where a photo goes: into the sheet's draft, or onto a homework that is entered. */
export type Place =
  | { readonly draft: string }
  | { readonly notebook: Notebook.Id; readonly id: string };

const nameOf = (place: Place) => ("draft" in place ? `draft ${place.draft}` : place.id);

/** What a screen shows of the work on its photos. Writing it clears the problem, as leaving does. */
export const state = Atom.family(
  ({ accountId, place }: { readonly accountId: string; readonly place: Place }) => {
    const at = work({ accountId, place: nameOf(place) });

    return Atom.writable(
      (get) => {
        const { running, problem } = get(at);

        return { running: running.size > 0, problem };
      },
      (ctx, _left: void) => ctx.set(at, { ...ctx.get(at), problem: Option.none() }),
    );
  },
);

const keep = Effect.fnUntraced(function* (place: Place, sealed: Photos.Sealed) {
  if ("draft" in place) return yield* PhotoDrafts.keep(place.draft, sealed);

  yield* (yield* SyncClient.Service).mutateAllOrFile(
    [adding(place.notebook, Homework.Id.make(place.id), sealed)],
    // The page has no form that could show a refusal, so its card does.
    { open: () => false },
  );
});

/** The command that puts a photo on a homework, with the photo. */
const adding = (notebook: Notebook.Id, id: Homework.Id, { ref, ct }: Photos.Sealed) =>
  SyncClient.call(
    Homework.addPhoto,
    { notebook, id, photo: ref },
    { blobs: [{ hash: ref.blob, key: ref.key, ct }] },
  );

/**
 * Reads a chosen photo, seals it and puts it in its place, unless "Verwerfen" dropped it meanwhile.
 * What goes wrong stands in `state`.
 */
export const put = (
  accountId: string,
  place: Place,
  reading: Effect.Effect<Photos.Taken, Photos.Unreadable>,
  registry: AtomRegistry.AtomRegistry,
) => {
  const at = work({ accountId, place: nameOf(place) });
  const isDropped = (turn: number) => turn < registry.get(at).dropped;

  return Effect.acquireUseRelease(
    Effect.sync(() =>
      registry.modify(at, (was) => [
        was.next,
        {
          ...was,
          next: was.next + 1,
          running: new Set([...was.running, was.next]),
          problem: Option.none(),
        },
      ]),
    ),
    (turn) =>
      reading.pipe(
        Effect.flatMap(Photos.seal),
        Effect.tap(({ ref }) =>
          Effect.sync(() =>
            registry.update(at, (was) => ({
              ...was,
              landed: new Map([...was.landed, [ref.blob, turn]]),
            })),
          ),
        ),
        Effect.flatMap((sealed) =>
          Effect.gen(function* () {
            if (isDropped(turn)) return;
            yield* keep(place, sealed);

            // "Verwerfen" looked for the draft's photos while this one was being written.
            if ("draft" in place && isDropped(turn)) {
              yield* PhotoDrafts.forget(place.draft, [sealed.ref.blob]);
            }
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() =>
            registry.update(at, (was) =>
              turn < was.dropped
                ? was
                : {
                    ...was,
                    failed: new Map([...was.failed, [turn, error._tag]]),
                    problem: Option.some(error._tag),
                  },
            ),
          ),
        ),
      ),
    (turn) =>
      Effect.sync(() =>
        registry.update(at, (was) => ({
          ...was,
          running: new Set([...was.running].filter((each) => each !== turn)),
        })),
      ),
  );
};

/**
 * Lets the student choose a photo and puts it in its place. All of it runs in the engine's scope,
 * never in the screen's: a sheet that closes meanwhile, or the app lock, doesn't lose the photo.
 */
export const choose = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly source: Photos.Source; readonly place: Place }>()(
    ({ source, place }, { registry }) =>
      Effect.flatMap(Photos.Service, (photos) => photos.pick(source)).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (reading) => put(accountId, place, reading, registry),
          }),
        ),
        AccountEngine.inEngineScope,
      ),
  ),
);

/**
 * Waits until every photo chosen for `draft` before this call is there, or didn't make it. Answers
 * their refs, and what one of those it waited for failed with. A photo chosen later belongs to a sheet
 * that was opened again meanwhile.
 */
const settled = ({ accountId, draft }: Draft, registry: AtomRegistry.AtomRegistry) => {
  const at = work({ accountId, place: nameOf({ draft }) });
  const { next, running } = registry.get(at);

  return Effect.gen(function* () {
    yield* AtomRegistry.toStream(registry, at).pipe(
      Stream.filter((now) => [...now.running].every((turn) => turn >= next)),
      Stream.runHead,
    );

    const { failed, landed } = registry.get(at);
    const refs = yield* PhotoDrafts.refs(draft);

    return {
      refs: refs.filter(({ blob }) => (landed.get(blob) ?? -1) < next),
      problem: Option.fromUndefinedOr(
        [...running].flatMap((turn) => failed.get(turn) ?? []).at(-1),
      ),
    };
  });
};

/** The student has left the problem of `place` behind. */
const clear = (accountId: string, place: Place, registry: AtomRegistry.AtomRegistry) =>
  Effect.sync(() => registry.set(state({ accountId, place }), undefined));

/** A photo chosen before the press didn't make it. `reason` is its error's tag. */
export class PhotoFailed extends Schema.TaggedError<
  PhotoFailed,
  { readonly brand: unique symbol }
>()("HomeworkPhotos.PhotoFailed", { reason: Schema.String }) {}

/**
 * Called at the press: the commands that enter the draft's photos with the new homework, and `forget`,
 * which takes exactly those out of the draft afterwards. A photo still being read is waited for, and
 * one that fails then fails the save, so no homework goes in without a photo its student chose.
 */
export const entering = (
  draft: Draft,
  homework: { readonly notebook: Notebook.Id; readonly id: Homework.Id },
  open: () => boolean,
  registry: AtomRegistry.AtomRegistry,
) => {
  const ready = settled(draft, registry);
  const { accountId } = draft;

  return Effect.gen(function* () {
    const { refs, problem } = yield* ready;

    if (Option.isSome(problem)) {
      if (open()) return yield* PhotoFailed.make({ reason: problem.value });

      // The sheet has gone, so the homework's page says that it lacks one.
      registry.update(work({ accountId, place: homework.id }), (was) => ({ ...was, problem }));
    }

    const calls = yield* Effect.forEach(
      refs,
      (ref) =>
        Effect.map(PhotoDrafts.sealed(ref.blob), (ct) =>
          Option.toArray(
            Option.map(ct, (bytes) => adding(homework.notebook, homework.id, { ref, ct: bytes })),
          ),
        ),
      { concurrency: 1 },
    );

    return { calls: calls.flat(), forget: forget(draft, refs, registry) };
  });
};

const forget = (
  { accountId, draft }: Draft,
  refs: ReadonlyArray<Attachments.Ref>,
  registry: AtomRegistry.AtomRegistry,
) =>
  PhotoDrafts.forget(
    draft,
    refs.map((ref) => ref.blob),
  ).pipe(Effect.andThen(clear(accountId, { draft }, registry)));

/**
 * "Verwerfen", called at the press: every photo chosen before it goes at once, and one still being
 * read belongs to no sheet from then on. A photo chosen later is another sheet's.
 */
export const discard = ({ accountId, draft }: Draft, registry: AtomRegistry.AtomRegistry) => {
  const at = work({ accountId, place: nameOf({ draft }) });
  const { next } = registry.get(at);

  registry.update(at, (was) => ({
    ...was,
    dropped: next,
    running: nothing.running,
    problem: Option.none(),
  }));

  return Effect.gen(function* () {
    const refs = yield* PhotoDrafts.refs(draft);
    // Read after them, so that a photo the next sheet put there meanwhile has its number.
    const { landed } = registry.get(at);

    yield* PhotoDrafts.forget(
      draft,
      refs.flatMap(({ blob }) => ((landed.get(blob) ?? -1) < next ? [blob] : [])),
    );
  });
};

/** Takes one photo out of the sheet again. */
export const drop = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly draft: string; readonly hash: string }>()(({ draft, hash }) =>
    AccountEngine.inEngineScope(PhotoDrafts.forget(draft, [hash])),
  ),
);

/** Takes a photo off a homework, on this device at once. A refusal gets a card. */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly id: string;
    readonly blob: string;
  }>()(({ notebook, id, blob }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(
        Homework.removePhoto,
        { notebook, id: Homework.Id.make(id), blob },
        { open: () => false, entry: blob },
      ),
    ).pipe(AccountEngine.inEngineScope),
  ),
);

/** A photo's picture for a screen, from the sheet's draft or from the engine. It goes with the screen. */
export const picture = Atom.family(
  ({ accountId, ref }: { readonly accountId: string; readonly ref: Attachments.Ref }) =>
    runtime(accountId).atom(Picture.live(ref)).pipe(Atom.setIdleTTL(0)),
);

/** A photo in the student's hand, and whether its homework stands beside the list or on a page of its own. */
export interface InHand {
  readonly photo: string;
  readonly page: "Beside" | "Own";
}

/** What the page of the homework `id` hands to the next one as the device folds (`usePhotoInHand`). */
export const inHand = Atom.family((_id: string) =>
  Atom.make<InHand | undefined>(undefined).pipe(Atom.setIdleTTL("5 seconds")),
);

/** The photos `refs` name as the screens draw them. `offline` says what one on its way waits for. */
export const shown = Atom.family(
  ({
    accountId,
    refs,
  }: {
    readonly accountId: string;
    readonly refs: ReadonlyArray<Attachments.Ref>;
  }) =>
    Atom.make((get): ReadonlyArray<HomeworkPhoto.Photo> => {
      const { disconnected } = get(DeviceStatus.status(accountId));
      const loading = HomeworkPhoto.Picture.Loading({ offline: disconnected });

      return refs.map((ref) => ({
        id: ref.blob,
        width: ref.width,
        height: ref.height,
        picture: Option.match(AsyncResult.value(get(picture({ accountId, ref }))), {
          // For the moment it takes to open it, which isn't the network's.
          onNone: () => HomeworkPhoto.Picture.Loading({ offline: false }),
          onSome: Picture.Shown.$match({
            Here: ({ uri }) => HomeworkPhoto.Picture.Here({ uri }),
            Coming: () => loading,
            Missing: () => HomeworkPhoto.Picture.Missing(),
          }),
        }),
      }));
    }),
);
