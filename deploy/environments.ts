import type { Input } from "alchemy/Input";
import * as Option from "effect/Option";

/**
 * Studienbuch's environments, each an Alchemy stage of the stack: `pr-<n>` for a pull request's
 * preview, `beta` for every push to `main`, and `prod`. Everything about one follows from its stage.
 */
export interface Environment {
  readonly stage: string;
  /** `STUDIENBUCH_ENVIRONMENT`, which turns on dev-only features such as persona sign-in. */
  readonly kind: "preview" | "beta" | "production";
  /**
   * The service's name on the host, which decides its grant there (fleet `hosts/srv-2/services.nix`):
   * `studienbuch-pr-<n>` falls under the previews' `studienbuch-pr`, any other under `studienbuch`.
   */
  readonly service: string;
  readonly hostName: string;
  /** Previews stay on the Tailnet. */
  readonly visibility: "public" | "tailnet";
  /** The service's memory limit. At most six previews run at a time. */
  readonly memory: string;
  /** Only a preview's database goes with it; the host dumps it first. */
  readonly dropDatabase: boolean;
  /**
   * `DATABASE_CONNECTIONS`: what the database's role may hold, and the server's pools stay within.
   * srv-2 shares 200 among every service's database (infra `hosts/srv-2/services.nix`): beta,
   * prod and six previews hold 146 of them.
   */
  readonly databaseConnections: number;
  /**
   * `STUDIENBUCH_NATIVE_APPS`: the native builds that talk to this environment, as the server's
   * `NativeApps.Apps` reads them. Previews are web only.
   */
  readonly nativeApps: Option.Option<NativeApps>;
  /**
   * The WebUntis school the import reads. Its account is the stage's SOPS keys `webuntis-username`
   * and `webuntis-password`. Only beta imports (D107): two logins with one account log each other
   * out (AGENTS.md rule 2), so production needs an account of its own first.
   */
  readonly webuntis: Option.Option<WebUntisSchool>;
  /**
   * After `AUTH_SECRET` rotated, the day the old secret stops counting, as `YYYY-MM-DD`
   * (`AUTH_SECRET_PREVIOUS_UNTIL`). Until then a device a student removed still learns to wipe
   * itself with a bearer the old one signed: the stage's SOPS key `auth-secret-previous`
   * (docs/operations/incident-response.md).
   */
  readonly previousAuthSecretUntil: Option.Option<string>;
  /**
   * The bucket at Scaleway for the list of deletions, which the server repeats after a restore
   * (`DELETIONS_S3_BUCKET`). fleet's `just studienbuch-eu-setup` makes it with a key of its own, and
   * puts that and the encryption key into SOPS. A deploy that names a key srv-2's SOPS file lacks
   * fails, so the setup comes first. A preview has demo data only and gets no list.
   */
  readonly deletionsBucket: Option.Option<string>;
  /** Where the server keeps photos, or none, and photos are off (ADR 0058), as on beta for now. */
  readonly photos: Option.Option<PhotoStore>;
}

/**
 * A bucket at Scaleway with a key of its own, both named after `store`. fleet's
 * `just studienbuch-eu-setup` makes them, and puts the key into SOPS. Previews run a pull request's
 * own code, so theirs reaches nothing of beta's. They share one bucket and one key, so only `prefix`
 * keeps them apart, which is enough for demo data.
 */
export interface PhotoStore {
  readonly store: "beta" | "previews";
  /** `S3_PREFIX`: `pr-<n>/` for a preview, whose photos the stack deletes with it. Empty on beta. */
  readonly prefix: Input<string>;
}

/** A school pinned by its login name and server, so a run needs no school search. */
export interface WebUntisSchool {
  readonly loginName: string;
  readonly serverUrl: string;
}

export interface NativeApps {
  readonly ios: ReadonlyArray<string>;
  readonly android: ReadonlyArray<{
    readonly package: string;
    readonly sha256: ReadonlyArray<string>;
  }>;
}

/**
 * TestFlight's beta and Play ship `dev.schnau.studienbuch` (apps/app/app.config.ts).
 * Play signs every build it installs with its app signing key (`gplay generated-apks list`). A build
 * installed outside Play carries the upload key, which passkeys would need listed too.
 */
const studienbuchApps: NativeApps = {
  ios: ["2243J9RD68.dev.schnau.studienbuch"],
  android: [
    {
      package: "dev.schnau.studienbuch",
      sha256: [
        "89:32:C3:C4:EC:3E:FA:61:76:8A:75:26:03:F2:77:40:9A:AD:E8:D6:AB:1E:4E:B8:47:98:65:89:F5:B0:47:B7",
      ],
    },
  ],
};

/** On iOS production ships as the old app's next version first, and as `dev.schnau.studienbuch` later (D146). */
const productionApps: NativeApps = {
  ...studienbuchApps,
  ios: ["2243J9RD68.de.haukeschnau.classMate", ...studienbuchApps.ios],
};

const preview = (pr: number): Environment => ({
  stage: `pr-${pr}`,
  kind: "preview",
  service: `studienbuch-pr-${pr}`,
  hostName: `pr-${pr}.studienbuch.schnau.dev`,
  visibility: "tailnet",
  memory: "512M",
  dropDatabase: true,
  databaseConnections: 11,
  nativeApps: Option.none(),
  webuntis: Option.none(),
  previousAuthSecretUntil: Option.none(),
  deletionsBucket: Option.none(),
  photos: Option.some({ store: "previews", prefix: `pr-${pr}/` }),
});

const beta: Environment = {
  stage: "beta",
  kind: "beta",
  service: "studienbuch-beta",
  hostName: "beta.studienbuch.app",
  visibility: "public",
  memory: "1G",
  dropDatabase: false,
  databaseConnections: 40,
  nativeApps: Option.some(studienbuchApps),
  webuntis: Option.some({
    loginName: "igs-lilienthal",
    serverUrl: "https://igs-lilienthal.webuntis.com",
  }),
  previousAuthSecretUntil: Option.none(),
  deletionsBucket: Option.some("urbs-studienbuch-deletions-beta"),
  photos: Option.none(),
};

const prod: Environment = {
  stage: "prod",
  kind: "production",
  service: "studienbuch",
  hostName: "studienbuch.app",
  visibility: "public",
  memory: "1G",
  dropDatabase: false,
  databaseConnections: 40,
  nativeApps: Option.some(productionApps),
  webuntis: Option.none(),
  previousAuthSecretUntil: Option.none(),
  deletionsBucket: Option.none(),
  photos: Option.none(),
};

/** The environment of a stage, or none for a stage that isn't one of Studienbuch's. */
export const of = (stage: string): Option.Option<Environment> => {
  if (stage === "beta") return Option.some(beta);
  if (stage === "prod") return Option.some(prod);
  // Calder names a pull request's stage `pr-<number>`, without leading zeros.
  const pr = /^pr-([1-9][0-9]*)$/.exec(stage)?.[1];
  return pr === undefined ? Option.none() : Option.some(preview(Number(pr)));
};

/** At most six previews run at a time (ADR 0007). */
const maxPreviews = 6;

/**
 * Why a new preview can't start beside the stages that have state, or none. A preview that runs
 * already always redeploys.
 */
export const noRoomFor = (
  preview: string,
  stages: ReadonlyArray<string>,
): Option.Option<string> => {
  const previews = stages.filter((stage) =>
    Option.exists(of(stage), (environment) => environment.kind === "preview"),
  );

  return previews.includes(preview) || previews.length < maxPreviews
    ? Option.none()
    : Option.some(
        `${previews.length} running (${previews.join(", ")}); rerun preview once one of them closes. A closed PR's stage goes nightly, or now with calder trigger studienbuch --inputs '{"reconcile":"previews"}'`,
      );
};

/** The root files nix/bundle.nix and its Bun install read. */
const bundleRootFiles = [
  "flake.nix",
  "flake.lock",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.base.json",
];

/**
 * Whether a changed file can change what a preview runs: the bundle's sources, which nix/bundle.nix
 * takes from apps/ and packages/ without their tests, the Nix that builds it, and this stack.
 */
export const deploys = (path: string): boolean =>
  ![".test.ts", ".test.tsx", ".bench.ts"].some((suffix) => path.endsWith(suffix)) &&
  (["apps/", "packages/", "nix/", "patches/", "deploy/"].some((dir) => path.startsWith(dir)) ||
    bundleRootFiles.includes(path));

export * as Environments from "./environments.ts";
