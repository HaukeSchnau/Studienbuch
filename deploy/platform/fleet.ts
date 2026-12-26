import * as Fleet from "@schnau/fleet";
import type { Input } from "alchemy/Input";
import type * as Redacted from "effect/Redacted";
import * as Option from "effect/Option";
import type { Environment } from "../environments.ts";
import * as Photos from "./photos.ts";

/** What Calder built and deploys: the revision, the JS bundle and Bun for the host's system. */
export interface Release {
  readonly revision: Input<string>;
  readonly bundle: Input<string>;
  readonly bun: Input<string>;
  /** The signed over-the-air updates, which only main's beta deploy has (ADR 0041). */
  readonly updates?: string;
}

/** A key of srv-2's SOPS file, or a value the host seals with its age key. */
export type Secret = { readonly sops: string } | Input<Redacted.Redacted<string>>;

/** The server's own secrets, by the variable that names each. */
export interface Secrets {
  readonly AUTH_SECRET: Secret;
  readonly DEMO_KEY_SEED: Secret;
  /** An SMTP URL. A preview has none and sets `MAIL_URL=capture:` instead. */
  readonly MAIL_URL?: Secret;
  /** The demo accounts' password, for the store review account. A preview signs in without one. */
  readonly DEMO_PASSWORD?: Secret;
}

/** The SOPS keys of an environment that isn't a preview, which an operator creates in infra. */
export const sopsSecrets = (environment: Environment): Secrets => {
  const key = (name: string) => ({ sops: `projects/studienbuch/${environment.stage}/${name}` });
  return {
    AUTH_SECRET: key("auth-secret"),
    DEMO_KEY_SEED: key("demo-key-seed"),
    MAIL_URL: key("mail-url"),
    DEMO_PASSWORD: key("demo-password"),
  };
};

/** Scaleway sends for studienbuch.app (infra `stacks/domains.ts` holds its DKIM and SPF records). */
const mailFrom = "Studienbuch <konto@studienbuch.app>";

/** The host, whose grants let Studienbuch run its services (infra `hosts/srv-2`). */
const host = "srv-2";

/**
 * srv-2's service controller, on 18120 because Calder's controller holds the module's default port
 * there (infra `hosts/srv-2/services.nix`). `Fleet.Service` takes another address only from
 * `FLEET_SERVICES_URL`. That stays set even once the ports no longer clash, as long as branches can
 * write beta's Alchemy state: without it, a forged host there would get main's placement token.
 */
export const controller = `http://${host}:18120`;

/**
 * `studienbuch-server <command>` from the bundle, on the release's own Bun. Bun reads no bunfig.toml
 * or .env file from the service's working directory.
 */
const server = (command: string) => [
  "{bun}/bin/bun",
  "--config=/dev/null",
  "--no-env-file",
  "{bundle}/server/main.mjs",
  command,
];

/** The release's store paths by the names `command` uses, `{bundle}` and the others. */
const pathsOf = (release: Release): Readonly<Record<string, Input<string>>> =>
  release.updates === undefined
    ? { bundle: release.bundle, bun: release.bun }
    : { bundle: release.bundle, bun: release.bun, updates: release.updates };

/**
 * The spec srv-2's service controller runs for an environment: the server and its database, with
 * the runtime contract's variables (hosting.md section 1). The host adds `HOST`, `PORT`,
 * `DATABASE_URL` and a `<NAME>_FILE` for each secret.
 */
export const spec = (environment: Environment, release: Release, secrets: Secrets) => ({
  host,
  name: environment.service,
  release: {
    revision: release.revision,
    paths: pathsOf(release),
  },
  command:
    release.updates === undefined
      ? server("serve")
      : [...server("serve"), "--updates", "{updates}"],
  prepare: server("prepare"),
  console: server("console"),
  endpoint: { hostName: environment.hostName, visibility: environment.visibility },
  health: { path: "/api/health/ready" },
  database: {
    env: "DATABASE_URL",
    majorVersion: 18,
    dropOnDelete: environment.dropDatabase,
    connections: environment.databaseConnections,
  },
  env: {
    STUDIENBUCH_ENVIRONMENT: environment.kind,
    DATABASE_CONNECTIONS: String(environment.databaseConnections),
    STUDIENBUCH_REVISION: release.revision,
    STUDIENBUCH_DEMO_SCHOOL: "seed",
    PUBLIC_URL: `https://${environment.hostName}`,
    PASSKEY_RP_ID: environment.hostName,
    MAIL_FROM: mailFrom,
    ...(secrets.MAIL_URL === undefined ? { MAIL_URL: "capture:" } : {}),
    // srv-2's own collector (fleet `services/observability`), which forwards to srv-1 and keeps
    // traces 7 days. Logs reach srv-1 through the journal within the privacy notice's 10 days, and
    // spans carry them as events; srv-1 would keep OTLP logs 30 days.
    OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
    OTEL_LOGS_EXPORTER: "none",
    OTEL_RESOURCE_ATTRIBUTES: `service.instance.id=${environment.service}`,
    ...Option.match(environment.nativeApps, {
      onNone: () => ({}),
      onSome: (apps) => ({ STUDIENBUCH_NATIVE_APPS: JSON.stringify(apps) }),
    }),
    ...Option.match(environment.webuntis, {
      onNone: () => ({}),
      onSome: (school) => ({
        WEBUNTIS_SCHOOL_LOGIN_NAME: school.loginName,
        WEBUNTIS_SERVER_URL: school.serverUrl,
      }),
    }),
    ...Option.match(environment.previousAuthSecretUntil, {
      onNone: () => ({}),
      onSome: (until) => ({ AUTH_SECRET_PREVIOUS_UNTIL: until }),
    }),
    ...Option.match(environment.deletionsBucket, {
      onNone: () => ({}),
      onSome: (bucket) => ({
        DELETIONS_S3_ENDPOINT: Photos.endpoint,
        DELETIONS_S3_REGION: Photos.region,
        DELETIONS_S3_BUCKET: bucket,
      }),
    }),
    ...Option.match(environment.photos, {
      onNone: () => ({}),
      onSome: ({ store, prefix }) => ({
        S3_ENDPOINT: Photos.endpoint,
        S3_REGION: Photos.region,
        S3_BUCKET: Photos.bucketOf(store),
        S3_PREFIX: prefix,
        // Who may upload, which is nobody without it (`PhotoAccounts` in apps/server).
        ...(store === "previews" ? { PHOTO_ACCOUNTS: "*" } : {}),
      }),
    }),
  },
  secrets: {
    ...secrets,
    // With the school in `env` from the same field, because the server needs all four or none.
    ...Option.match(environment.webuntis, {
      onNone: () => ({}),
      onSome: () => ({
        WEBUNTIS_USERNAME: { sops: `projects/studienbuch/${environment.stage}/webuntis-username` },
        WEBUNTIS_PASSWORD: { sops: `projects/studienbuch/${environment.stage}/webuntis-password` },
      }),
    }),
    // With its date in `env` from the same field, because the server needs both or neither.
    ...Option.match(environment.previousAuthSecretUntil, {
      onNone: () => ({}),
      onSome: () => ({
        AUTH_SECRET_PREVIOUS: {
          sops: `projects/studienbuch/${environment.stage}/auth-secret-previous`,
        },
      }),
    }),
    // With the bucket in `env` from the same field, because the server needs all six or none.
    ...Option.match(environment.deletionsBucket, {
      onNone: () => ({}),
      onSome: () => {
        const key = (name: string) => ({
          sops: `projects/studienbuch/s3/${environment.stage}-deletions/${name}`,
        });
        return {
          DELETIONS_S3_ACCESS_KEY_ID: key("access-key-id"),
          DELETIONS_S3_SECRET_ACCESS_KEY: key("secret-access-key"),
          DELETIONS_ENCRYPTION_KEY: key("encryption-key"),
        };
      },
    }),
    // With the bucket in `env` from the same field, because a server with keys and no bucket doesn't
    // start.
    ...Option.match(environment.photos, {
      onNone: () => ({}),
      onSome: ({ store }) => ({
        S3_ACCESS_KEY_ID: { sops: `projects/studienbuch/s3/${store}/access-key-id` },
        S3_SECRET_ACCESS_KEY: { sops: `projects/studienbuch/s3/${store}/secret-access-key` },
      }),
    }),
  },
  memory: { max: environment.memory },
});

/** Studienbuch's server on srv-2. Its attributes include the host's public addresses. */
export const service = (environment: Environment, release: Release, secrets: Secrets) =>
  Fleet.Service("Server", spec(environment, release, secrets));
