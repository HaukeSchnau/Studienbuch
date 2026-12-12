import { defineRule, type Context, type ESTree } from "vite-plus/lint/plugins";

import { importOf, resolve } from "../bindings.ts";
import { enclosingFunction, isFunction, pathOf, unwrap, type FunctionNode } from "../syntax.ts";
import { tests, withFixtures, type Scope } from "../scope.ts";

export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: tests,
};

// `Atom.fn` and `Atom.pull` always run an effect or a stream. `Atom.make` and
// `Atom.subscriptionRef` run one only when handed one.
const ALWAYS = new Set(["Atom.fn", "Atom.pull"]);

const WHEN_EFFECTFUL = new Set(["Atom.make", "Atom.subscriptionRef"]);

type Identifier = Extract<ESTree.Node, { type: "Identifier" }>;

// Expressions whose value is never an effect.
const PLAIN = new Set([
  "Literal",
  "TemplateLiteral",
  "ObjectExpression",
  "ArrayExpression",
  "UnaryExpression",
  "BinaryExpression",
  "NewExpression",
]);

const EFFECT_MODULES = new Set(["effect/Effect", "effect/Stream"]);

/** The identifier a member or call chain such as `Effect.succeed(1).pipe(…)` starts from. */
function rootOf(node: ESTree.Node): ESTree.Node {
  let current = unwrap(node);

  for (;;) {
    if (current.type === "MemberExpression") current = unwrap(current.object);
    else if (current.type === "CallExpression") current = unwrap(current.callee);
    else return current;
  }
}

/** Whether `node` starts from the `Effect` or `Stream` module. */
function fromEffectModule(context: Context, node: ESTree.Node): boolean {
  const root = rootOf(node);
  const binding = root.type === "Identifier" ? importOf(context, root) : null;

  if (binding === null) return false;

  return binding.module === "effect"
    ? binding.name === "Effect" || binding.name === "Stream"
    : EFFECT_MODULES.has(binding.module) && binding.name === "*";
}

/** Whether `node` starts from one of Effect's data modules, such as `Option.none()`. */
function fromDataModule(context: Context, node: ESTree.Node): boolean {
  const root = rootOf(node);
  const binding = root.type === "Identifier" ? importOf(context, root) : null;

  if (binding === null || fromEffectModule(context, node)) return false;

  return binding.module === "effect" || binding.module.startsWith("effect/");
}

/** The function `identifier` names in this file: a declaration, or a `const` holding one. */
function localFunction(context: Context, identifier: ESTree.Node): FunctionNode | null {
  if (identifier.type !== "Identifier") return null;

  const definition = resolve(context, identifier, identifier.name)?.defs[0];

  if (definition?.type === "FunctionName" && isFunction(definition.node)) return definition.node;

  if (definition?.type !== "Variable" || definition.node.type !== "VariableDeclarator") return null;

  const init = definition.node.init === null ? null : unwrap(definition.node.init);

  return init !== null && isFunction(init) ? init : null;
}

/** The value a `const` in this file starts with, null for anything else. */
function localValue(context: Context, identifier: Identifier): ESTree.Node | null {
  const definition = resolve(context, identifier, identifier.name)?.defs[0];

  if (definition?.type !== "Variable" || definition.node.type !== "VariableDeclarator") return null;

  return definition.node.init;
}

/**
 * An effect atom runs on a runtime. `Atom.runtime.addGlobalLayer(Textless.loggers)` in
 * `infra/telemetry/Logging.ts` reaches every runtime, but an atom made without one runs on
 * Effect's default services and logs a failure with its text, which can quote a row the device
 * opened.
 */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow an effect or stream atom made without an atom runtime in the app.",
    },
    messages: {
      noRuntime:
        "`{{call}}` with an effect or a stream runs without a runtime and logs through Effect's own loggers, with text. Make it with a runtime: `Logging.runtime.{{method}}(…)` from infra/telemetry/Logging.ts when it needs no service, or the feature's own runtime. Every runtime logs through `Textless.loggers`.",
    },
  },
  create(context) {
    // The `return`s of each function, collected as the file is walked and read at its end.
    const returns = new Map<FunctionNode, Array<ESTree.Node>>();
    const candidates: Array<{ readonly node: ESTree.CallExpression; readonly call: string }> = [];

    const returnsOf = (fn: FunctionNode): ReadonlyArray<ESTree.Node> =>
      fn.body?.type === "BlockStatement" ? (returns.get(fn) ?? []) : fn.body ? [fn.body] : [];

    /**
     * Whether `node` is, or returns, an effect or a stream, following the file's own `const`s and
     * functions. A read's call of another module's function counts as plain: derivations call
     * imported pure functions all the time, and the rule sees one file at a time.
     */
    const effectful = (node: ESTree.Node, seen: Set<ESTree.Node>): boolean => {
      const expression = unwrap(node);

      if (seen.has(expression)) return false;

      seen.add(expression);

      if (isFunction(expression)) {
        return returnsOf(expression).some((returned) => effectful(returned, seen));
      }

      if (fromEffectModule(context, expression)) return true;

      if (expression.type === "Identifier") {
        const value = localFunction(context, expression) ?? localValue(context, expression);

        return value !== null && effectful(value, seen);
      }

      if (expression.type !== "CallExpression") return false;

      const callee = unwrap(expression.callee);

      // `x.pipe(Effect.map(…))` is an effect when `x` is, or when a step is from `Effect` or `Stream`.
      if (callee.type === "MemberExpression" && pathOf(callee.property) === "pipe") {
        return (
          effectful(callee.object, seen) ||
          expression.arguments.some((step) => fromEffectModule(context, step))
        );
      }

      // A call of the file's own function is an effect when that function returns one.
      const called = localFunction(context, callee);

      return called !== null && returnsOf(called).some((returned) => effectful(returned, seen));
    };

    /**
     * Whether an atom's starting value is one the rule can see is plain: a literal, a value from
     * one of Effect's data modules such as `Option.none()`, or the file's own plain `const` or
     * function result. A value from another module may be an effect, such as `Replay.run`.
     */
    const plain = (node: ESTree.Node, seen: Set<ESTree.Node>): boolean => {
      const expression = unwrap(node);

      if (seen.has(expression)) return true;

      seen.add(expression);

      if (PLAIN.has(expression.type)) return true;

      if (expression.type === "ConditionalExpression") {
        return plain(expression.consequent, seen) && plain(expression.alternate, seen);
      }

      if (expression.type === "LogicalExpression") {
        return plain(expression.left, seen) && plain(expression.right, seen);
      }

      if (expression.type === "Identifier") {
        if (expression.name === "undefined") return true;

        // A parameter, such as a family's key, is the caller's value.
        const definition = resolve(context, expression, expression.name)?.defs[0];

        if (definition?.type === "Parameter") return true;

        const value = localValue(context, expression);

        return value !== null && plain(value, seen);
      }

      if (fromDataModule(context, expression)) return true;

      const called =
        expression.type === "CallExpression"
          ? localFunction(context, unwrap(expression.callee))
          : null;

      return called !== null && returnsOf(called).every((returned) => plain(returned, seen));
    };

    /** Whether `argument` makes `Atom.make` or `Atom.subscriptionRef` run an effect or a stream. */
    const runsEffect = (argument: ESTree.Node): boolean => {
      const read =
        isFunction(unwrap(argument)) || localFunction(context, unwrap(argument)) !== null;

      return effectful(argument, new Set()) || (!read && !plain(argument, new Set()));
    };

    return {
      ReturnStatement(node) {
        const fn = enclosingFunction(node);

        if (fn === null || node.argument === null) return;

        returns.set(fn, [...(returns.get(fn) ?? []), node.argument]);
      },
      CallExpression(node) {
        const call = pathOf(node.callee);

        if (call !== null && (ALWAYS.has(call) || WHEN_EFFECTFUL.has(call))) {
          candidates.push({ node, call });
        }
      },
      "Program:exit"() {
        for (const { node, call } of candidates) {
          const argument = node.arguments[0];

          const flagged = ALWAYS.has(call) || (argument !== undefined && runsEffect(argument));

          if (!flagged) continue;

          const method = call === "Atom.make" ? "atom" : call.slice("Atom.".length);

          context.report({ node, messageId: "noRuntime", data: { call, method } });
        }
      },
    };
  },
});
