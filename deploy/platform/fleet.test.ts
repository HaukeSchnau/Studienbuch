import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Environments } from "../environments.ts";
import * as Platform from "./fleet.ts";

const release = {
  revision: "8f3c2a1e",
  bundle: "/nix/store/aaaa-studienbuch-bundle",
  bun: "/nix/store/bbbb-bun-1.4.4",
};
const environment = (stage: string) => Option.getOrThrow(Environments.of(stage));

describe("Platform.spec", () => {
  it("runs a preview on the Tailnet with captured mail and a database that goes with it", () => {
    const generated = { AUTH_SECRET: Redacted.make("a"), DEMO_KEY_SEED: Redacted.make("b") };

    assert.deepStrictEqual(Platform.spec(environment("pr-7"), release, generated), {
      host: "srv-2",
      name: "studienbuch-pr-7",
      release: { revision: "8f3c2a1e", paths: { bundle: release.bundle, bun: release.bun } },
      command: [
        "{bun}/bin/bun",
        "--config=/dev/null",
        "--no-env-file",
        "{bundle}/server/main.mjs",
        "serve",
      ],
      prepare: [
        "{bun}/bin/bun",
        "--config=/dev/null",
        "--no-env-file",
        "{bundle}/server/main.mjs",
        "prepare",
      ],
      console: [
        "{bun}/bin/bun",
        "--config=/dev/null",
        "--no-env-file",
        "{bundle}/server/main.mjs",
        "console",
      ],
      endpoint: { hostName: "pr-7.studienbuch.schnau.dev", visibility: "tailnet" },
      health: { path: "/api/health/ready" },
      database: { env: "DATABASE_URL", majorVersion: 18, dropOnDelete: true, connections: 11 },
      env: {
        STUDIENBUCH_ENVIRONMENT: "preview",
        DATABASE_CONNECTIONS: "11",
        STUDIENBUCH_REVISION: "8f3c2a1e",
        STUDIENBUCH_DEMO_SCHOOL: "seed",
        PUBLIC_URL: "https://pr-7.studienbuch.schnau.dev",
        PASSKEY_RP_ID: "pr-7.studienbuch.schnau.dev",
        MAIL_FROM: "Studienbuch <konto@studienbuch.app>",
        MAIL_URL: "capture:",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
        OTEL_LOGS_EXPORTER: "none",
        OTEL_RESOURCE_ATTRIBUTES: "service.instance.id=studienbuch-pr-7",
        S3_ENDPOINT: "https://s3.fr-par.scw.cloud",
        S3_REGION: "fr-par",
        S3_BUCKET: "urbs-studienbuch-photos-previews",
        S3_PREFIX: "pr-7/",
        PHOTO_ACCOUNTS: "*",
      },
      secrets: {
        ...generated,
        S3_ACCESS_KEY_ID: { sops: "projects/studienbuch/s3/previews/access-key-id" },
        S3_SECRET_ACCESS_KEY: { sops: "projects/studienbuch/s3/previews/secret-access-key" },
      },
      memory: { max: "512M" },
    });
  });

  it("keeps beta's database and reads its mail, demo password, WebUntis account and every key from SOPS", () => {
    const beta = environment("beta");
    const spec = Platform.spec(beta, release, Platform.sopsSecrets(beta));

    assert.deepStrictEqual(spec.database, {
      env: "DATABASE_URL",
      majorVersion: 18,
      dropOnDelete: false,
      connections: 40,
    });
    assert.deepStrictEqual(spec.secrets, {
      AUTH_SECRET: { sops: "projects/studienbuch/beta/auth-secret" },
      DEMO_KEY_SEED: { sops: "projects/studienbuch/beta/demo-key-seed" },
      MAIL_URL: { sops: "projects/studienbuch/beta/mail-url" },
      DEMO_PASSWORD: { sops: "projects/studienbuch/beta/demo-password" },
      WEBUNTIS_USERNAME: { sops: "projects/studienbuch/beta/webuntis-username" },
      WEBUNTIS_PASSWORD: { sops: "projects/studienbuch/beta/webuntis-password" },
      DELETIONS_S3_ACCESS_KEY_ID: { sops: "projects/studienbuch/s3/beta-deletions/access-key-id" },
      DELETIONS_S3_SECRET_ACCESS_KEY: {
        sops: "projects/studienbuch/s3/beta-deletions/secret-access-key",
      },
      DELETIONS_ENCRYPTION_KEY: { sops: "projects/studienbuch/s3/beta-deletions/encryption-key" },
    });
    assert.deepStrictEqual(
      [spec.env.DELETIONS_S3_ENDPOINT, spec.env.DELETIONS_S3_REGION, spec.env.DELETIONS_S3_BUCKET],
      ["https://s3.fr-par.scw.cloud", "fr-par", "urbs-studienbuch-deletions-beta"],
    );
    assert.deepStrictEqual(
      [spec.env.WEBUNTIS_SCHOOL_LOGIN_NAME, spec.env.WEBUNTIS_SERVER_URL],
      ["igs-lilienthal", "https://igs-lilienthal.webuntis.com"],
    );
    assert.isFalse("MAIL_URL" in spec.env);
    assert.deepStrictEqual(
      [spec.env.STUDIENBUCH_ENVIRONMENT, spec.env.PASSKEY_RP_ID, spec.env.DATABASE_CONNECTIONS],
      ["beta", "beta.studienbuch.app", "40"],
    );
    assert.deepStrictEqual(JSON.parse(spec.env.STUDIENBUCH_NATIVE_APPS ?? "null"), {
      ios: ["2243J9RD68.dev.schnau.studienbuch"],
      android: [
        {
          package: "dev.schnau.studienbuch",
          sha256: [
            "89:32:C3:C4:EC:3E:FA:61:76:8A:75:26:03:F2:77:40:9A:AD:E8:D6:AB:1E:4E:B8:47:98:65:89:F5:B0:47:B7",
          ],
        },
      ],
    });
  });

  it("serves the signed updates only when the deploy has them", () => {
    const beta = environment("beta");
    const updates = "/nix/store/cccc-studienbuch-updates";
    const spec = Platform.spec(beta, { ...release, updates }, Platform.sopsSecrets(beta));

    assert.deepStrictEqual(
      [spec.release.paths, spec.command],
      [
        { bundle: release.bundle, bun: release.bun, updates },
        [
          "{bun}/bin/bun",
          "--config=/dev/null",
          "--no-env-file",
          "{bundle}/server/main.mjs",
          "serve",
          "--updates",
          "{updates}",
        ],
      ],
    );
  });

  it("reads the old AUTH_SECRET from SOPS during a rotation, with the day it stops counting", () => {
    const beta = { ...environment("beta"), previousAuthSecretUntil: Option.some("2027-03-12") };
    const spec = Platform.spec(beta, release, Platform.sopsSecrets(beta));

    assert.deepStrictEqual(
      [spec.secrets.AUTH_SECRET_PREVIOUS, spec.env.AUTH_SECRET_PREVIOUS_UNTIL],
      [{ sops: "projects/studienbuch/beta/auth-secret-previous" }, "2027-03-12"],
    );
  });

  it("gives production neither the WebUntis account nor the school, and no list of deletions yet", () => {
    const prod = environment("prod");
    const spec = Platform.spec(prod, release, Platform.sopsSecrets(prod));
    const names = [...Object.keys(spec.secrets), ...Object.keys(spec.env)];

    assert.deepStrictEqual(
      names.filter((name) => name.startsWith("WEBUNTIS_") || name.startsWith("DELETIONS_")),
      [],
    );
  });

  // With a store's keys but without its bucket the server doesn't start, and without the accounts
  // nobody may upload photos.
  it("gives a server all of a store's variables or none of them", () => {
    const stores = {
      photos: [
        ...["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
        ...["S3_PREFIX", "PHOTO_ACCOUNTS"],
      ],
      deletions: [
        ...["DELETIONS_S3_ENDPOINT", "DELETIONS_S3_REGION", "DELETIONS_S3_BUCKET"],
        ...["DELETIONS_S3_ACCESS_KEY_ID", "DELETIONS_S3_SECRET_ACCESS_KEY"],
        "DELETIONS_ENCRYPTION_KEY",
      ],
    };
    const given = (stage: string, names: ReadonlyArray<string>) => {
      const spec = Platform.spec(
        environment(stage),
        release,
        Platform.sopsSecrets(environment(stage)),
      );
      const held = { ...spec.env, ...spec.secrets };
      return names.filter((name) => name in held).length;
    };

    assert.deepStrictEqual(
      ["pr-7", "beta", "prod"].map((stage) => [
        given(stage, stores.photos),
        given(stage, stores.deletions),
      ]),
      [
        [7, 0],
        [0, 6],
        [0, 0],
      ],
    );
  });
});
