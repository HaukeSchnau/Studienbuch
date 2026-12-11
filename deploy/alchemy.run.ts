import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Hetzner from "@alchemy.run/hetzner";
import * as Fleet from "@schnau/fleet";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as State from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { readFileSync } from "node:fs";
import { Environments } from "./environments.ts";
import * as Platform from "./platform/fleet.ts";

/** infra's Domains stack (`stacks/domains.ts`), which holds the studienbuch.app zone. */
interface Domains {
  readonly studienbuchApp: { readonly zoneId: string };
}

// Alchemy reads the environment once it has imported this module.
process.env.FLEET_SERVICES_URL ??= Platform.controller;

// Calder hands the studienbuch.app zone's Hetzner token as a file (.calder/ci.ts); Alchemy's Hetzner
// provider reads it from HCLOUD_TOKEN.
if (process.env.HCLOUD_TOKEN_FILE !== undefined) {
  process.env.HCLOUD_TOKEN ??= readFileSync(process.env.HCLOUD_TOKEN_FILE, "utf8").trim();
}

/** What Calder hands every deploy and plan (`.calder/ci.ts`). */
const release: Platform.Release = {
  revision: Config.String("CALDER_REVISION"),
  bundle: Config.String("CALDER_BUNDLE"),
  node: Config.String("CALDER_NODE"),
};

/**
 * Stops a new preview while three others run. srv-2's grant caps Studienbuch's services as well,
 * but its refusal can't say which previews take the room. A destroyed stage leaves no state.
 */
const roomForPreview = Effect.fn(function* (stage: string) {
  // A stack can't require the state store, but the store is part of every stack's context.
  const store = yield* Effect.serviceOption(State.State);
  if (Option.isNone(store)) return;

  const stack = yield* Alchemy.Stack;
  // Every stage with resources, and none before the stack's first deploy.
  const stages = yield* (yield* store.value).listStages(stack.name).pipe(Effect.orDie);

  yield* Option.match(Environments.noRoomFor(stage, stages), {
    onNone: () => Effect.void,
    onSome: Effect.die,
  });
});

/**
 * A preview's secrets, generated once per stage and kept in Alchemy's state, which every holder of
 * the account's state-store token can read. That is fine for a Tailnet preview with demo data only;
 * beta and prod read theirs from srv-2's SOPS file.
 */
const previewSecrets = Effect.gen(function* () {
  const authSecret = yield* Alchemy.Random("AuthSecret");
  const demoKeySeed = yield* Alchemy.Random("DemoKeySeed");
  return { AUTH_SECRET: authSecret.text, DEMO_KEY_SEED: demoKeySeed.text };
});

/** The server of one environment, with its DNS record when it is public. */
const deploy = Effect.fn(function* (environment: Environments.Environment) {
  if (environment.kind === "production") {
    // A second A record for studienbuch.app would send half of the legacy apps' traffic here.
    return yield* Effect.die("prod waits for the legacy apps to leave studienbuch.app (D10)");
  }
  if (environment.kind === "preview") yield* roomForPreview(environment.stage);

  const server = yield* Platform.service(
    environment,
    release,
    environment.kind === "preview" ? yield* previewSecrets : Platform.sopsSecrets(environment),
  );

  if (environment.visibility === "public") {
    const domains = yield* Alchemy.stackRef<Domains>("Domains", { stage: "prod" });
    const ipv4 = server.address.ipv4.pipe(
      Output.mapEffect((ipv4) =>
        ipv4 === undefined
          ? Effect.die("srv-2 reports no public IPv4 address")
          : Effect.succeed(ipv4),
      ),
    );

    yield* Cloudflare.DNS.Record("Address", {
      zoneId: Output.map(domains, (domains) => domains.studienbuchApp.zoneId),
      name: environment.hostName,
      type: "A",
      content: ipv4,
      ttl: 300,
    }).pipe(
      // The old stack's beta record carries no owner, so the first deploy takes it over.
      Alchemy.AdoptPolicy.adopt(true),
    );

    // The same record in fleet's copy of the zone at Hetzner, which takes over once the nameservers
    // move (fleet's docs/studienbuch-eu-move.md). The Cloudflare record goes with Cloudflare's zone.
    yield* Hetzner.RecordSet("AddressHetzner", {
      zone: Hetzner.Zone.lookup({ name: "studienbuch.app" }),
      name: environment.hostName.replace(/\.?studienbuch\.app$/, "") || "@",
      type: "A",
      records: [{ value: ipv4 }],
      ttl: 300,
    });
  }

  const url = `https://${environment.hostName}`;
  return { url, readiness: `${url}/api/health/ready` };
});

export default Alchemy.Stack(
  "Studienbuch",
  {
    providers: Layer.mergeAll(Fleet.providers(), Cloudflare.providers()).pipe(
      Layer.provideMerge(Hetzner.providers()),
    ),
    // The fleet's state store. Only Alchemy beta.85 or newer may use it: older versions can replace
    // its key.
    state: Cloudflare.state({ workerName: "alchemy-state-store-fleet" }),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return yield* Option.match(Environments.of(stage), {
      onNone: () => Effect.die(`${stage} is not one of Studienbuch's stages`),
      onSome: deploy,
    });
  }),
);
