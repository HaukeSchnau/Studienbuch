import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { Environments } from "./environments.ts";

describe("Environments.of", () => {
  it("gives each stage its service, host and database policy", () => {
    const cases = [
      ["pr-12", "studienbuch-pr-12", "pr-12.studienbuch.schnau.dev", "tailnet", true],
      ["beta", "studienbuch-beta", "beta.studienbuch.app", "public", false],
      ["prod", "studienbuch", "studienbuch.app", "public", false],
    ] as const;

    for (const [stage, service, hostName, visibility, dropDatabase] of cases) {
      const environment = Option.getOrThrow(Environments.of(stage));
      assert.deepStrictEqual(
        [
          environment.service,
          environment.hostName,
          environment.visibility,
          environment.dropDatabase,
        ],
        [service, hostName, visibility, dropDatabase],
      );
    }
  });

  it("lets production's old and new iOS app use its passkeys, and beta's only the new one", () => {
    const ios = (stage: string) =>
      Option.getOrThrow(Option.getOrThrow(Environments.of(stage)).nativeApps).ios;

    assert.deepStrictEqual(ios("beta"), ["2243J9RD68.dev.schnau.studienbuch"]);
    assert.deepStrictEqual(ios("prod"), [
      "2243J9RD68.de.haukeschnau.classMate",
      "2243J9RD68.dev.schnau.studienbuch",
    ]);
  });

  it("lets a seventh preview wait for one of six running previews, but redeploys a running one", () => {
    const stages = ["beta", "pr-3", "pr-4", "pr-5", "pr-6", "pr-7", "pr-9"];

    assert.deepStrictEqual(
      Environments.noRoomFor("pr-12", stages),
      Option.some(
        '6 running (pr-3, pr-4, pr-5, pr-6, pr-7, pr-9); rerun preview once one of them closes. A closed PR\'s stage goes nightly, or now with calder trigger studienbuch --inputs \'{"reconcile":"previews"}\'',
      ),
    );
    assert.isTrue(Option.isNone(Environments.noRoomFor("pr-7", stages)));
    assert.isTrue(Option.isNone(Environments.noRoomFor("pr-12", stages.slice(0, 6))));
  });

  it("lets only the bundle's sources, the Nix that builds it and the stack start a preview", () => {
    const cases = [
      ["apps/app/src/features/today/Today.tsx", true],
      ["packages/core/src/Homework.ts", true],
      ["deploy/alchemy.run.ts", true],
      ["nix/bundle.nix", true],
      ["bun.lock", true],
      ["packages/core/src/Homework.test.ts", false],
      ["apps/app/src/features/today/Today.browser.test.tsx", false],
      ["docs/adr/0007-previews-on-srv-2-deployed-before-checks-finish.md", false],
      ["AGENTS.md", false],
      [".calder/ci.ts", false],
      ["tools/oxlint/plugin.ts", false],
    ] as const;

    for (const [path, deploys] of cases)
      assert.strictEqual(Environments.deploys(path), deploys, path);
  });

  it("knows no stage besides beta, prod and a pull request's", () => {
    for (const stage of [
      "pr-",
      "pr-0",
      "pr-012",
      "pr-1a",
      "pr-1-2",
      "Beta",
      "staging",
      "live_ci",
    ]) {
      assert.isTrue(Option.isNone(Environments.of(stage)), stage);
    }
  });
});
