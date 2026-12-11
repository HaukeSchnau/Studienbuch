// `node src/updates/main.ts sign`: main's `sign-updates` step in .calder/ci.ts, which signs the
// native export for beta's release (ADR 0040). The key comes from `UPDATES_SIGNING_KEY`, or the file
// `UPDATES_SIGNING_KEY_FILE` names.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SecretFiles } from "../infra/config/SecretFiles.ts";
import { Signing } from "./Signing.ts";

const decodeConfig = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const sign = Command.make(
  "sign",
  {
    exportDir: Flag.Directory("export", { mustExist: true }).pipe(
      Flag.withDescription("What `expo export --platform ios --platform android` wrote"),
    ),
    out: Flag.String("out").pipe(Flag.withDescription("A new directory for the release")),
    runtimeIos: Flag.String("runtime-ios").pipe(
      Flag.withDescription("The iOS runtime version CI computed for the store builds"),
    ),
    runtimeAndroid: Flag.String("runtime-android").pipe(
      Flag.withDescription("The Android runtime version CI computed for the store builds"),
    ),
    expoConfig: Flag.FileText("expo-config").pipe(
      Flag.withDescription("The app's config from `expo config --json --type public`"),
    ),
    certificate: Flag.FileText("certificate").pipe(
      Flag.withDescription("The certificate the app pins, apps/app/updates/certificate.pem"),
    ),
  },
  Effect.fn("Updates.sign")(function* (flags) {
    const crypto = yield* Crypto.Crypto;
    const pem = yield* Config.Redacted("UPDATES_SIGNING_KEY");

    yield* Signing.write({
      exportDir: flags.exportDir,
      out: flags.out,
      runtimes: { ios: flags.runtimeIos, android: flags.runtimeAndroid },
      expoConfig: yield* decodeConfig(flags.expoConfig),
      createdAt: yield* DateTime.now,
      ids: { ios: yield* crypto.randomUUIDv4(), android: yield* crypto.randomUUIDv4() },
      keys: yield* Signing.keys(Redacted.value(pem), flags.certificate),
    });

    yield* Console.log(`Signed the updates for iOS and Android into ${flags.out}`);
  }),
).pipe(Command.withDescription("Signs a native export into a release's updates"));

const command = Command.make("updates").pipe(
  Command.withDescription("Over-the-air updates"),
  Command.withSubcommands([sign]),
);

Command.run(command, { version: "0" }).pipe(
  Effect.provide(SecretFiles.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  NodeRuntime.runMain,
);
