import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Fleet from "@schnau/fleet";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as State from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Environments } from "./environments.ts";
import * as Platform from "./platform/fleet.ts";
import * as Photos from "./platform/photos.ts";
import { forPreviews, state } from "./platform/state.ts";

/** infra's Domains stack (`stacks/domains.ts`), which holds the studienbuch.app zone. */
interface Domains {
  readonly studienbuchApp: { readonly zoneId: string };
}

// Alchemy reads the environment once it has imported this module.
process.env.FLEET_SERVICES_URL ??= Platform.controller;

/** What Calder hands every deploy and plan (`.calder/ci.ts`). */
const release: Platform.Release = {
  revision: Config.String("CALDER_REVISION"),
  bundle: Config.String("CALDER_BUNDLE"),
  bun: Config.String("CALDER_BUN"),
};

/**
 * The preview's `skipCode` in `.calder/ci.ts`: this run deploys no preview, and that's no failure, so
 * the pull request can still merge. Calder shows the last line printed as the reason.
 */
const noPreviewCode = 75;

/** Exits once the reason is written, which a full pipe would otherwise drop. */
const skipPreview = (reason: string) =>
  Effect.callback<never>(() => {
    process.stderr.write(`no preview: ${reason}\n`, () => process.exit(noPreviewCode));
  });

/** A page of a pull request's changed files from Gitea, at most 50 by its default limit. */
const ChangedFiles = Schema.Array(
  Schema.Struct({ filename: Schema.String, previous_filename: Schema.optional(Schema.String) }),
);

/**
 * Every path the pull request changes against its merge base, both names of a renamed file, or none
 * when Gitea can't say within 30 seconds, and the preview then deploys.
 */
const changedPaths = Effect.fn(
  function* (pr: string) {
    const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const page = (n: number) =>
      client
        .get(`https://git.schnau.dev/api/v1/repos/schnau/Studienbuch/pulls/${pr}/files`, {
          urlParams: { page: n, limit: 50 },
        })
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ChangedFiles)));

    const paths: Array<string> = [];
    for (let n = 1; ; n++) {
      const files = yield* page(n);
      paths.push(
        ...files.flatMap((file) => [
          file.filename,
          ...(file.previous_filename === undefined ? [] : [file.previous_filename]),
        ]),
      );
      if (files.length === 0) return Option.some(paths);
    }
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.timeout("30 seconds"),
  Effect.option,
  Effect.map(Option.flatten),
);

/**
 * Skips a new preview whose pull request changes nothing it deploys, or while six others run
 * (ADR 0033). A running preview always redeploys, so it never shows what its pull request reverted.
 * srv-2's grant caps the previews as well, but its refusal can't say which previews take
 * the room. A destroyed stage leaves no state.
 */
const previewOrSkip = Effect.fn(function* (stage: string) {
  // A stack can't require the state store, but the store is part of every stack's context.
  const store = yield* Effect.serviceOption(State.State);
  if (Option.isNone(store)) return;

  const stack = yield* Alchemy.Stack;
  // Every stage with resources, and none before the stack's first deploy.
  const stages = (yield* store.value).listStages(stack.name).pipe(Effect.orDie);
  if ((yield* stages).includes(stage)) return;

  const paths = yield* changedPaths(stage.slice("pr-".length));
  if (Option.exists(paths, (paths) => !paths.some(Environments.deploys)))
    return yield* skipPreview("this pull request changes nothing a preview deploys");

  // Read again: another pull request may have taken a slot while Gitea answered.
  yield* Option.match(Environments.noRoomFor(stage, yield* stages), {
    onNone: () => Effect.void,
    onSome: skipPreview,
  });
});

/**
 * A preview's secrets, generated once per stage and kept in Alchemy's state, which every pull request's
 * preview step can read (deploy/platform/state.ts). That is fine for a Tailnet preview with demo data only;
 * beta and prod read theirs from srv-2's SOPS file.
 */
const previewSecrets = Effect.gen(function* () {
  const authSecret = yield* Alchemy.Random("AuthSecret");
  const demoKeySeed = yield* Alchemy.Random("DemoKeySeed");
  return { AUTH_SECRET: authSecret.text, DEMO_KEY_SEED: demoKeySeed.text };
});

/** A preview's photos go with it, after its server (`Photos.PreviewPhotos`). Beta's stay. */
const withOwnPhotos = Effect.fn(function* (environment: Environments.Environment) {
  if (environment.kind !== "preview" || Option.isNone(environment.photos)) return environment;

  const { prefix } = yield* Photos.PreviewPhotos("Photos", {});
  return { ...environment, photos: Option.some({ ...environment.photos.value, prefix }) };
});

/** The server of one environment, with its DNS record when it is public. */
const deploy = Effect.fn(function* (environment: Environments.Environment) {
  if (environment.kind === "production") {
    // A second A record for studienbuch.app would send half of the legacy apps' traffic here.
    return yield* Effect.die("prod waits for the legacy apps to leave studienbuch.app (D10)");
  }
  if ((environment.kind === "preview") !== (yield* forPreviews))
    return yield* Effect.die(
      `${environment.stage} belongs in the other state store (deploy/platform/state.ts)`,
    );
  if (environment.kind === "preview") yield* previewOrSkip(environment.stage);

  // Only main's beta deploy gets the signed updates, as an artifact of its own (.calder/ci.ts).
  const updates = yield* Config.option(Config.String("CALDER_UPDATES"));
  const server = yield* Platform.service(
    yield* withOwnPhotos(environment),
    Option.match(updates, {
      onNone: () => release,
      onSome: (path) => ({ ...release, updates: path }),
    }),
    environment.kind === "preview" ? yield* previewSecrets : Platform.sopsSecrets(environment),
  );

  if (environment.visibility === "public") {
    const domains = yield* Alchemy.stackRef<Domains>("Domains", { stage: "prod" });
    yield* Cloudflare.DNS.Record("Address", {
      zoneId: Output.map(domains, (domains) => domains.studienbuchApp.zoneId),
      name: environment.hostName,
      type: "A",
      content: server.address.ipv4.pipe(
        Output.mapEffect((ipv4) =>
          ipv4 === undefined
            ? Effect.die("srv-2 reports no public IPv4 address")
            : Effect.succeed(ipv4),
        ),
      ),
      ttl: 300,
    }).pipe(
      // The old stack's beta record carries no owner, so the first deploy takes it over.
      Alchemy.AdoptPolicy.adopt(true),
    );
  }

  const url = `https://${environment.hostName}`;
  return { url, readiness: `${url}/api/health/ready` };
});

export default Alchemy.Stack(
  "Studienbuch",
  {
    providers: Layer.mergeAll(Fleet.providers(), Cloudflare.providers(), Photos.providers),
    state,
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return yield* Option.match(Environments.of(stage), {
      onNone: () => Effect.die(`${stage} is not one of Studienbuch's stages`),
      onSome: deploy,
    });
  }),
);
