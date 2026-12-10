import { assert, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

// public/sw.js in Node: one VM context per worker, over one in-memory CacheStorage that the workers
// share, as in a browser. The fake follows the spec where the worker leans on it: `addAll` stores
// all of its files or none, and a deleted cache's object still takes writes that no one sees. Each
// release has the shell and a chunk of its own, `<version>.js`.

const source = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "public/sw.js"), "utf8");
const origin = "https://studienbuch.test";
const shell = `${origin}/app/index.html`;
const hour = 60 * 60 * 1000;

interface Copy {
  readonly url: string;
}

interface WorkerEvent {
  readonly waitUntil?: (promise: Promise<unknown>) => void;
  readonly request?: { readonly method: string; readonly url: string; readonly mode: string };
  readonly respondWith?: (answer: Promise<Copy | undefined>) => void;
}

type Entries = Map<string, Copy>;

const networkError = () => {
  // oxlint-disable-next-line schnau/no-throwing-errors -- stands in for the browser's fetch, which rejects on a network error, and sw.js relies on that.
  throw new TypeError("network error");
};

const browser = () => {
  const stored = new Map<string, Entries>();
  const holds = new Map<string, { requested: () => void; free: Promise<void> }>();
  const failures = new Set<string>();
  const clock = { now: 1_800_000_000_000, online: true };

  const fetch = async (url: string): Promise<Copy> => {
    if (!clock.online) return networkError();

    const hold = holds.get(url);

    if (hold !== undefined) {
      holds.delete(url);
      hold.requested();
      await hold.free;
    }

    if (failures.delete(url)) return networkError();

    return { url };
  };

  const cache = (entries: Entries) => ({
    addAll: async (urls: ReadonlyArray<string>) => {
      const copies = await Promise.all(urls.map(fetch));

      for (const copy of copies) entries.set(copy.url, copy);
    },
    match: async (request: string | { readonly url: string }) =>
      entries.get(request instanceof Object ? request.url : request),
  });

  const caches = {
    keys: async () => [...stored.keys()],
    open: async (name: string) => {
      const entries = stored.get(name) ?? new Map();

      stored.set(name, entries);

      return cache(entries);
    },
    delete: async (name: string) => stored.delete(name),
    match: async (url: string, options: { readonly cacheName: string }) =>
      stored.get(options.cacheName)?.get(url),
  };

  /** Starts a worker of release `version` under `scope`, as the browser does after its download. */
  const worker = (version: string, scope: "/app" | "/app/" = "/app") => {
    const handlers = new Map<string, (event: WorkerEvent) => void>();
    const registration = { scope: `${origin}${scope}`, unregistered: false };

    const self = {
      registration: {
        scope: registration.scope,
        unregister: async () => (registration.unregistered = true),
      },
      location: { origin },
      addEventListener: (type: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(type, handler),
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    };

    const release = { version, files: ["index.html", `${version}.js`] };

    NodeVM.runInNewContext(source.replace('"__PRECACHE__"', JSON.stringify(release)), {
      self,
      caches,
      fetch: (request: { readonly url: string }) => fetch(request.url),
      Date: { now: () => clock.now },
      Response: { error: () => undefined },
      URL,
      setTimeout,
      clearTimeout,
    });

    const lifecycle = (type: "install" | "activate") => {
      let done: Promise<unknown> = Promise.resolve();

      handlers.get(type)?.({ waitUntil: (promise: Promise<unknown>) => (done = promise) });

      return done;
    };

    const respond = (url: string, mode: string) => {
      let answer: Promise<Copy | undefined> = Promise.resolve(undefined);

      handlers.get("fetch")?.({
        request: { method: "GET", url, mode },
        respondWith: (response: Promise<Copy | undefined>) => (answer = response),
      });

      return answer.then(
        (copy) => copy?.url,
        () => undefined,
      );
    };

    return {
      registration,
      install: () =>
        lifecycle("install").then(
          () => "installed" as const,
          () => "failed" as const,
        ),
      activate: () => lifecycle("activate"),
      /** What a start at `/app/` shows: the shell's address, or undefined for an error page. */
      start: () => respond(`${origin}/app/`, "navigate"),
      /** What a page this worker controls gets for `file`, or undefined when it fails to load. */
      load: (file: string) => respond(`${origin}/app/${file}`, "cors"),
    };
  };

  return {
    clock,
    worker,
    /** Holds the next download of `file` until `free`. Resolves once it was asked for. */
    hold: (file: string) => {
      let free = () => {};

      const requested = new Promise<void>((resolve) =>
        holds.set(`${origin}/app/${file}`, {
          requested: resolve,
          free: new Promise((release) => (free = release)),
        }),
      );

      return { requested, free: () => free() };
    },
    /** Fails the next download of `file`. */
    fail: (file: string) => failures.add(`${origin}/app/${file}`),
    /** Each release cache as its version, with the number of files it holds. */
    copies: () =>
      [...stored.entries()].map(([name, entries]) => `${name.split("-").at(-1)}:${entries.size}`),
    offline: () => {
      clock.online = false;
    },
  };
};

it("starts offline after its first install lost a file", async () => {
  const b = browser();

  b.fail("A.js");
  assert.strictEqual(await b.worker("A").install(), "failed");

  const retry = b.worker("A");

  assert.strictEqual(await retry.install(), "installed");
  await retry.activate();
  b.offline();

  assert.strictEqual(await retry.start(), shell);
  assert.strictEqual(await retry.load("A.js"), `${origin}/app/A.js`);
});

it("keeps loading the release before for a tab still running it", async () => {
  const b = browser();
  const before = b.worker("A");

  await before.install();
  await before.activate();
  b.clock.now += 1000;
  const after = b.worker("B");

  await after.install();
  await after.activate();
  b.offline();

  assert.deepStrictEqual(b.copies(), ["A:2", "B:2"]);
  assert.strictEqual(await after.load("A.js"), `${origin}/app/A.js`);
  assert.strictEqual(await after.start(), shell);
});

it("lets a worker of the legacy /app/ scope write no copies and unregister", async () => {
  const b = browser();
  const current = b.worker("A");

  await current.install();
  await current.activate();
  b.clock.now += 1000;
  const legacy = b.worker("B", "/app/");

  assert.strictEqual(await legacy.install(), "installed");
  await legacy.activate();
  b.offline();

  assert.deepStrictEqual(b.copies(), ["A:2"]);
  assert.isTrue(legacy.registration.unregistered);
  assert.strictEqual(await current.start(), shell);
  assert.strictEqual(await legacy.start(), shell);
});

it("drops older releases and abandoned unfinished copies, and keeps young unfinished ones", async () => {
  const b = browser();

  await b.worker("X").install();
  b.clock.now += 1000;
  await b.worker("B").install();
  b.clock.now += 1000;
  b.fail("E.js");
  await b.worker("E").install();
  b.clock.now += 2 * hour;
  b.fail("F.js");
  await b.worker("F").install();
  b.clock.now += 1000;
  const newest = b.worker("N");

  await newest.install();
  await newest.activate();
  b.offline();

  assert.deepStrictEqual(b.copies(), ["B:2", "F:0", "N:2"]);
  assert.strictEqual(await newest.load("B.js"), `${origin}/app/B.js`);
});

it("fills another copy when its own was deleted while it was being filled", async () => {
  const b = browser();
  const before = b.worker("Z");

  await before.install();
  b.clock.now += 1000;
  const held = b.hold("A.js");
  const slow = b.worker("A");
  const filling = slow.install();

  await held.requested;
  // The device's clock jumps, so the copy A is filling looks abandoned when Z activates.
  b.clock.now += 2 * hour;
  await before.activate();
  held.free();

  assert.strictEqual(await filling, "installed");
  await slow.activate();
  b.offline();

  assert.deepStrictEqual(b.copies(), ["Z:2", "A:2"]);
  assert.strictEqual(await slow.load("A.js"), `${origin}/app/A.js`);
  assert.strictEqual(await slow.load("Z.js"), `${origin}/app/Z.js`);
});
