import * as Option from "effect/Option";

/**
 * The file of ours at `where` in a stack, if it is one: a phone runs one bundle, which is where
 * `here` is. Its path holds an id of this installation, so it is only called `bundle`.
 * `bundle-file.web.ts` is the browser's.
 */
export const bundleFile = (where: string, here: string | undefined): Option.Option<string> =>
  where === here ? Option.some("bundle") : Option.none();
