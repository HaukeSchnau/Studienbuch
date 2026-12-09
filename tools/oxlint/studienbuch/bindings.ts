import type { Context, ESTree, Scope, Variable } from "vite-plus/lint/plugins";

import { moduleExportName } from "./syntax.ts";

type Identifier = Extract<ESTree.Node, { type: "Identifier" }>;

export interface Import {
  readonly module: string;
  /** The exported name, or `*` for a namespace or default import. */
  readonly name: string;
}

/** The variable `name` refers to at `node`, null for an undeclared global. */
export function resolve(context: Context, node: ESTree.Node, name: string): Variable | null {
  for (
    let scope: Scope | null = context.sourceCode.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(name);

    if (variable !== undefined) return variable;
  }

  return null;
}

/** What `identifier` was imported as, null for a local or a global. */
export function importOf(context: Context, identifier: Identifier): Import | null {
  const definition = resolve(context, identifier, identifier.name)?.defs[0];

  if (definition?.type !== "ImportBinding" || definition.parent?.type !== "ImportDeclaration") {
    return null;
  }

  const module = definition.parent.source.value;
  const specifier = definition.node;

  return specifier.type === "ImportSpecifier"
    ? { module, name: moduleExportName(specifier.imported) }
    : { module, name: "*" };
}

/** Whether `identifier` is `* as Effect from "effect/Effect"` or `{ Effect } from "effect"`. */
export function isEffectModule(context: Context, identifier: Identifier): boolean {
  const binding = importOf(context, identifier);

  return (
    (binding?.module === "effect/Effect" && binding.name === "*") ||
    (binding?.module === "effect" && binding.name === "Effect")
  );
}

/**
 * Whether `identifier` reads a global such as `window`: a reference that no declaration in the
 * file binds. Unlike `sourceCode.isGlobalReference`, this needs no `env` naming the global.
 */
export function isGlobalRead(context: Context, identifier: Identifier): boolean {
  const reference = context.sourceCode
    .getScope(identifier)
    .references.find((candidate) => candidate.identifier === identifier);

  return reference !== undefined && (reference.resolved?.scope.type ?? "global") === "global";
}
