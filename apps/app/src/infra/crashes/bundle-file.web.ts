import * as Option from "effect/Option";

/**
 * The file of ours at `where` in a stack, if it is one: a script this page loaded, by the hash the
 * web export put in its name. `bundle` in development, whose scripts have none.
 */
export const bundleFile = (where: string): Option.Option<string> => {
  if (!performance.getEntriesByType("resource").some((loaded) => loaded.name === where)) {
    return Option.none();
  }

  const path = where.replace(/[?#].*$/su, "");

  return path.endsWith(".bundle")
    ? Option.some("bundle")
    : Option.fromNullishOr(/-(?<hash>[0-9a-f]{32})\.js$/u.exec(path)?.groups?.hash);
};
