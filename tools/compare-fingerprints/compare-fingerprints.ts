// Writes the pull request's note on its native fingerprints to <out> as `{ "markdown": ... }`, from
// what quick-checks (.calder/ci.ts) kept in <dir>: `head-` and `base-<platform>.json` as
// `expo-updates runtimeversion:resolve` printed them, and `base`, the main commit and how it was found.
// Usage: node tools/compare-fingerprints/compare-fingerprints.ts <dir> <out>
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Source = Schema.Struct({
  // "file", "dir", "contents" or "package" today; a newer @expo/fingerprint may add one.
  type: Schema.String,
  filePath: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  hash: Schema.NullOr(Schema.String),
});

const Fingerprint = Schema.Struct({
  runtimeVersion: Schema.String,
  fingerprintSources: Schema.Array(Source),
});

const decodeFingerprint = Schema.decodeUnknownOption(Schema.fromJsonString(Fingerprint));

const platforms = [
  { key: "ios", label: "iOS" },
  { key: "android", label: "Android" },
] as const;

const doc =
  "https://tangled.schnau.dev/schnau.dev/studienbuch/blob/main/docs/operations/over-the-air-updates.md#when-a-pull-request-changes-the-native-fingerprint";

const [dir, out] = process.argv.slice(2);

if (dir === undefined || out === undefined) {
  console.error("usage: compare-fingerprints <dir> <out>");
  process.exit(2);
}

const read = (name: string) => {
  const path = NodePath.join(dir, name);

  return NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : undefined;
};

/** A fingerprint runtime() kept, if it finished: a failed resolve leaves an empty or partial file. */
const fingerprintOf = (name: string) => {
  const text = read(name);

  return text === undefined ? Option.none() : decodeFingerprint(text);
};

const short = (version: string) => `\`${version.slice(0, 8)}\``;

/** A source's identity across two fingerprints, and how a reader recognizes it. */
const keyOf = (source: typeof Source.Type) =>
  (source.type === "package" ? source.name : (source.filePath ?? source.id)) ?? source.type;

/** What differs between two fingerprints' sources, as short labels. */
const moved = (head: typeof Fingerprint.Type, base: typeof Fingerprint.Type) => {
  const before = new Map(base.fingerprintSources.map((source) => [keyOf(source), source]));
  const after = new Map(head.fingerprintSources.map((source) => [keyOf(source), source]));

  return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) => {
    const was = before.get(key);
    const is = after.get(key);

    if (was?.hash === is?.hash) return [];

    if (was === undefined) return [`\`${key}\` (new)`];

    if (is === undefined) return [`\`${key}\` (removed)`];

    return was.version !== undefined && is.version !== undefined && was.version !== is.version
      ? [`\`${key}\` ${was.version} → ${is.version}`]
      : [`\`${key}\``];
  });
};

const markdown = (() => {
  const base = read("base")?.trim().split(" ");

  const compared = platforms.flatMap(({ key, label }) =>
    Option.match(
      Option.all({
        head: fingerprintOf(`head-${key}.json`),
        base: fingerprintOf(`base-${key}.json`),
      }),
      { onNone: () => [], onSome: (pair) => [{ label, ...pair }] },
    ),
  );

  if (base === undefined || compared.length < platforms.length)
    return "Couldn't compare the native fingerprint with main's; the `quick-checks` log says why.";

  const [revision = "", how] = base;

  const from =
    how === "merge-base"
      ? `\`${revision.slice(0, 12)}\`, where this branch left main`
      : `main's head \`${revision.slice(0, 12)}\` (the forge doesn't have this commit to find where it left main)`;

  const changed = compared.filter((pair) => pair.head.runtimeVersion !== pair.base.runtimeVersion);

  if (changed.length === 0)
    return `The native fingerprint is the same as at ${from} (${compared
      .map((pair) => `${pair.label} ${short(pair.head.runtimeVersion)}`)
      .join(", ")}), so installed apps get this change over the air.`;

  const versions = compared
    .map((pair) =>
      pair.head.runtimeVersion === pair.base.runtimeVersion
        ? `${pair.label} unchanged`
        : `${pair.label} ${short(pair.base.runtimeVersion)} → ${short(pair.head.runtimeVersion)}`,
    )
    .join(", ");

  const sources = [...new Set(changed.flatMap((pair) => moved(pair.head, pair.base)))];

  const listed =
    sources.length === 0
      ? `Expo's fingerprint sources don't say what moved since ${from}.`
      : `What moved since ${from}: ${sources.slice(0, 8).join(", ")}${sources.length > 8 ? `, and ${sources.length - 8} more` : ""}.`;

  return [
    `**This pull request changes the native fingerprint** (${versions}). After it merges, installed apps get no over-the-air update until a new store build is installed.`,
    "",
    `${listed} [What to do before a release that must reach phones](${doc}).`,
  ].join("\n");
})();

NodeFS.writeFileSync(out, JSON.stringify({ markdown }));

console.log(markdown);
