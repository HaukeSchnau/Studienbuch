import { defineRule, type Context, type ESTree } from "vite-plus/lint/plugins";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { importOf } from "../bindings.ts";
import { memberKey, moduleExportName, propertyKey, staticString, unwrap } from "../syntax.ts";
import { clientCode, type Scope } from "../scope.ts";

// A platform file runs on its platform only. A file with a `.web` twin is the phones' half of a
// split, so it is skipped in `create`.
export const scope: Scope = {
  files: clientCode,
  excludeFiles: ["**/*.{native,ios,android}.{ts,tsx}"],
};

// The web build resolves `react-native` to apps/app's react-native-web, so that copy is the truth.
const webRequire = NodeModule.createRequire(
  NodePath.resolve(import.meta.dirname, "../../../../apps/app/package.json"),
);

const { version }: { readonly version: string } = webRequire("react-native-web/package.json");

let webApis: ReadonlyMap<string, ReadonlySet<string>> | undefined;

/**
 * Each export of react-native-web with its members. Loaded on first use, because vite.config.ts
 * imports every rule and loading react-native-web takes about 0.4 s.
 */
function webApisOnce() {
  webApis ??= new Map(
    Object.entries<object>(webRequire("react-native-web"))
      .filter(([name]) => name !== "__esModule")
      .map(([name, value]) => {
        // Every name `in` finds on the export, its prototypes' included.
        const members = new Set<string>();

        for (
          let object: object | null = value;
          object !== null;
          object = Reflect.getPrototypeOf(object)
        ) {
          for (const member of Object.getOwnPropertyNames(object)) members.add(member);
        }

        return [name, members];
      }),
  );

  return webApis;
}

// What react-native-web 0.21.4 has but stubs out. What is missing outright comes from the
// installed package instead. Keyboard's and StatusBar's empty methods lose nothing on the web.
const STUBS = new Map<string, "empty" | "throws">([
  ["AccessibilityInfo.announceForAccessibility", "empty"],
  ["AccessibilityInfo.setAccessibilityFocus", "empty"],
  ["Alert.alert", "empty"],
  ["BackHandler.addEventListener", "empty"],
  ["BackHandler.exitApp", "empty"],
  ["Dimensions.set", "throws"],
  ["findNodeHandle", "throws"],
]);

interface Problem {
  readonly messageId: "missing" | "empty" | "throws";
  readonly name: string;
}

/** What goes wrong on the web when code reads `member` of React Native's `api`, if anything. */
function problemOf(api: string, member: string | null): Problem | null {
  const members = webApisOnce().get(api);

  if (members === undefined) return { messageId: "missing", name: api };

  const name = member === null ? api : `${api}.${member}`;

  if (member !== null && !members.has(member)) return { messageId: "missing", name };

  const stub = STUBS.get(name);

  return stub === undefined ? null : { messageId: stub, name };
}

/** Whether `name` is bound to `import { <export> } from "react-native"`, `*` for the namespace. */
function isReactNative(context: Context, node: ESTree.Node, exported: string): boolean {
  const binding = node.type === "Identifier" ? importOf(context, node) : null;

  return binding?.module === "react-native" && binding.name === exported;
}

/** React Native's `Platform.OS`, imported by name under any alias or through the namespace. */
function isPlatformOS(context: Context, node: ESTree.Node): boolean {
  const expression = unwrap(node);

  if (expression.type !== "MemberExpression" || memberKey(expression) !== "OS") return false;

  const platform = unwrap(expression.object);

  if (platform.type !== "MemberExpression") return isReactNative(context, platform, "Platform");

  return memberKey(platform) === "Platform" && isReactNative(context, unwrap(platform.object), "*");
}

/** The OS a `Platform.OS === "…"` or `!==` comparison names, with whether it says "is". */
function comparison(
  context: Context,
  node: ESTree.Node,
): { readonly os: string; readonly is: boolean } | null {
  if (node.type !== "BinaryExpression") return null;

  const is = node.operator === "===" || node.operator === "==";

  if (!is && node.operator !== "!==" && node.operator !== "!=") return null;

  const os = isPlatformOS(context, node.left)
    ? staticString(node.right)
    : isPlatformOS(context, node.right)
      ? staticString(node.left)
      : null;

  return os === null ? null : { os, is };
}

/** Whether `test` is true only off the web: `Platform.OS !== "web"`, `Platform.OS === "ios"`. */
function onlyOffTheWeb(context: Context, test: ESTree.Node): boolean {
  const node = unwrap(test);

  if (node.type === "UnaryExpression" && node.operator === "!")
    return trueOnTheWeb(context, node.argument);

  if (node.type === "LogicalExpression" && node.operator === "&&") {
    return onlyOffTheWeb(context, node.left) || onlyOffTheWeb(context, node.right);
  }

  if (node.type === "LogicalExpression" && node.operator === "||") {
    return onlyOffTheWeb(context, node.left) && onlyOffTheWeb(context, node.right);
  }

  const compared = comparison(context, node);

  return compared !== null && compared.is === (compared.os !== "web");
}

/** Whether `test` is always true on the web: `Platform.OS === "web"`, `Platform.OS !== "ios"`. */
function trueOnTheWeb(context: Context, test: ESTree.Node): boolean {
  const node = unwrap(test);

  if (node.type === "UnaryExpression" && node.operator === "!")
    return onlyOffTheWeb(context, node.argument);

  if (node.type === "LogicalExpression" && node.operator === "&&") {
    return trueOnTheWeb(context, node.left) && trueOnTheWeb(context, node.right);
  }

  if (node.type === "LogicalExpression" && node.operator === "||") {
    return trueOnTheWeb(context, node.left) || trueOnTheWeb(context, node.right);
  }

  const compared = comparison(context, node);

  return compared !== null && compared.is === (compared.os === "web");
}

/** `if (Platform.OS === "web") return;`: the statements after it never run on the web. */
function leavesOnTheWeb(context: Context, statement: ESTree.Node): boolean {
  if (statement.type !== "IfStatement" || !trueOnTheWeb(context, statement.test)) return false;

  const exit =
    statement.consequent.type === "BlockStatement"
      ? statement.consequent.body.at(-1)
      : statement.consequent;

  return exit?.type === "ReturnStatement" || exit?.type === "ThrowStatement";
}

/** Whether a `Platform.OS` check around `node` keeps it from running on the web. */
function guarded(context: Context, node: ESTree.Node): boolean {
  for (
    let child = node, parent = node.parent;
    parent !== null;
    child = parent, parent = parent.parent
  ) {
    if (parent.type === "IfStatement" || parent.type === "ConditionalExpression") {
      if (child === parent.consequent && onlyOffTheWeb(context, parent.test)) return true;

      if (child === parent.alternate && trueOnTheWeb(context, parent.test)) return true;
    }

    if (parent.type === "LogicalExpression" && child === parent.right) {
      if (parent.operator === "&&" && onlyOffTheWeb(context, parent.left)) return true;

      if (parent.operator === "||" && trueOnTheWeb(context, parent.left)) return true;
    }

    // A function declaration is hoisted, so the web's branch may call it before it returns.
    if (parent.type === "BlockStatement" && child.type !== "FunctionDeclaration") {
      const body: ReadonlyArray<ESTree.Node> = parent.body;

      if (
        body.slice(0, body.indexOf(child)).some((statement) => leavesOnTheWeb(context, statement))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Whether the file is the phones' half of a split whose web half sits next to it. A twin keeps the
 * extension, as `schnau/platform-twin-extension` requires.
 */
function hasWebTwin(context: Context): boolean {
  const { dir, name, ext } = NodePath.parse(context.filename);

  return NodeFS.existsSync(NodePath.join(dir, `${name}.web${ext}`));
}

/** The member read off `node`, as in `node.member`, null for anything else. */
function memberOf(node: ESTree.Node): ESTree.MemberExpression | null {
  const parent = node.parent;

  return parent?.type === "MemberExpression" && parent.object === node ? parent : null;
}

/** Code that runs on the web calls only what react-native-web implements. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow React Native APIs that react-native-web lacks or leaves empty, in code that runs on the web.",
    },
    messages: {
      missing: `react-native-web ${version} has no \`{{name}}\`, so this throws or reads undefined on the web. Run it behind \`Platform.OS !== "web"\`, or move it into a .native.tsx file or a file with a .web.tsx twin.`,
      missingExport: `react-native-web ${version} has no \`{{name}}\` export, so the web's Vite build fails on this import whatever guards its use. Import it in a .native.tsx file or a file with a .web.tsx twin, or read it off \`* as ReactNative\` behind \`Platform.OS !== "web"\`.`,
      throws: `react-native-web ${version} throws on \`{{name}}\`. Run it behind \`Platform.OS !== "web"\`, or move it into a .native.tsx file or a file with a .web.tsx twin.`,
      empty: `react-native-web ${version} leaves \`{{name}}\` empty, so it does nothing on the web. Give the web its own way behind \`Platform.OS === "web"\`, or a .web.tsx twin.`,
    },
  },
  create(context) {
    if (hasWebTwin(context)) return {};

    const report = (node: ESTree.Node, problem: Problem | null) => {
      if (problem !== null && !guarded(context, node)) {
        context.report({ node, messageId: problem.messageId, data: { name: problem.name } });
      }
    };

    // Each read of a binding. Type positions such as `typeof Alert.alert` are no references.
    const reads = (specifier: ESTree.Node) =>
      context.sourceCode
        .getDeclaredVariables(specifier)
        .flatMap((variable) => variable.references)
        .map((reference) => reference.identifier);

    /** Reports a read of React Native's `api` at `node`, and of the members read off it. */
    const check = (node: ESTree.Node, api: string) => {
      const parent = node.parent;

      // `const { announceForAccessibility } = AccessibilityInfo`
      if (parent?.type === "VariableDeclarator" && parent.init === node) {
        if (parent.id.type !== "ObjectPattern") return report(node, problemOf(api, null));

        for (const property of parent.id.properties) {
          const key = property.type === "Property" ? propertyKey(property) : null;

          if (key !== null) report(property, problemOf(api, key));
        }

        return;
      }

      const member = memberOf(node);
      const key = member === null ? null : memberKey(member);

      report(member !== null && key !== null ? member : node, problemOf(api, key));
    };

    // A missing named export fails the web's Vite build, so no guard around its use helps.
    const reportMissingExport = (node: ESTree.Node, name: string) => {
      if (!webApisOnce().has(name))
        context.report({ node, messageId: "missingExport", data: { name } });
    };

    return {
      ExportNamedDeclaration(node) {
        if (node.source?.value !== "react-native" || node.exportKind === "type") return;

        for (const specifier of node.specifiers) {
          if (specifier.exportKind !== "type")
            reportMissingExport(specifier, moduleExportName(specifier.local));
        }
      },
      ImportDeclaration(node) {
        if (node.source.value !== "react-native" || node.importKind === "type") return;

        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier") {
            if (specifier.importKind === "type") continue;

            const api = moduleExportName(specifier.imported);

            reportMissingExport(specifier, api);

            if (webApisOnce().has(api)) {
              for (const identifier of reads(specifier)) check(identifier, api);
            }
          } else if (specifier.type === "ImportDefaultSpecifier") {
            reportMissingExport(specifier, "default");
          } else {
            // `* as ReactNative`: `ReactNative.Alert.alert`.
            for (const identifier of reads(specifier)) {
              const namespace = memberOf(identifier);
              const api = namespace === null ? null : memberKey(namespace);

              if (namespace !== null && api !== null) check(namespace, api);
            }
          }
        }
      },
    };
  },
});
