import { assert, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

// public/sw.js in Node: one VM context per worker, over one in-memory CacheStorage that the workers
// share, as a browser's two registrations (`/app` and the legacy `/app/`) do. The fake follows the
// spec where the worker leans on it: `addAll` stores all of its files or none, and a deleted
// cache's object still takes writes that no one sees.

const source = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "public/sw.js"), "utf8");
const origin = "https://studienbuch.test";
const files = ["index.html", "a.js", "b.js"];
const hour = 60 * 60 * 1000;

interface Copy {
  readonly ok: boolean;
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

    return { ok: true, url };
  };

  const cache = (entries: Entries) => ({
    addAll: async (urls: ReadonlyArray<string>) => {
      const copies = await Promise.all(urls.map(fetch));

      for (const copy of copies) entries.set(copy.url, copy);
    },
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
  const worker = (version: string, scope: "/app" | "/app/") => {
    const handlers = new Map<string, (event: WorkerEvent) => void>();

    const self = {
      registration: { scope: `${origin}${scope}` },
      location: { origin },
      addEventListener: (type: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(type, handler),
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    };

    NodeVM.runInNewContext(source.replace('"__PRECACHE__"', JSON.stringify({ version, files })), {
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

    return {
      install: () =>
        lifecycle("install").then(
          () => "installed" as const,
          () => "failed" as const,
        ),
      activate: () => lifecycle("activate"),
      /** The page a start at `/app/` gets, or undefined for the browser's error page. */
      start: () => {
        let page: Promise<Copy | undefined> = Promise.resolve(undefined);

        handlers.get("fetch")?.({
          request: { method: "GET", url: `${origin}/app/`, mode: "navigate" },
          respondWith: (answer: Promise<Copy | undefined>) => (page = answer),
        });

        return page;
      },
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

const shell = `${origin}/app/index.html`;

it("starts offline after its first install lost a file", async () => {
  const b = browser();

  b.fail("a.js");
  assert.strictEqual(await b.worker("A", "/app").install(), "failed");

  const retry = b.worker("A", "/app");

  assert.strictEqual(await retry.install(), "installed");
  await retry.activate();
  b.offline();

  assert.strictEqual((await retry.start())?.url, shell);
});

it("keeps the last complete release while installs under both scopes overlap", async () => {
  const b = browser();
  const a = b.worker("A", "/app");

  await a.install();
  await a.activate();

  b.clock.now += 1000;
  const held = b.hold("b.js");
  const legacy = b.worker("B", "/app/");
  const filling = legacy.install();

  await held.requested;
  b.clock.now += 1000;
  b.fail("a.js");
  assert.strictEqual(await b.worker("C", "/app").install(), "failed");

  held.free();
  assert.strictEqual(await filling, "installed");
  await legacy.activate();
  b.offline();

  assert.deepStrictEqual(b.copies(), ["A:3", "B:3", "C:0"]);
  assert.strictEqual((await legacy.start())?.url, shell);
  assert.strictEqual((await a.start())?.url, shell);
});

it("keeps both copies of one release installed under both scopes", async () => {
  const b = browser();
  const held = b.hold("b.js");
  const first = b.worker("A", "/app/");
  const filling = first.install();

  await held.requested;
  b.clock.now += 1000;
  const second = b.worker("A", "/app");

  assert.strictEqual(await second.install(), "installed");
  held.free();
  assert.strictEqual(await filling, "installed");
  await Promise.all([first.activate(), second.activate()]);

  assert.deepStrictEqual(b.copies(), ["A:3", "A:3"]);
});

it("keeps the release before when an older one activates late under the other scope", async () => {
  const b = browser();

  await b.worker("B", "/app").install();
  b.clock.now += 1000;
  const held = b.hold("b.js");
  const late = b.worker("A", "/app/");
  const filling = late.install();

  await held.requested;
  b.clock.now += 1000;
  const newest = b.worker("C", "/app");

  await newest.install();
  await newest.activate();
  held.free();
  await filling;
  await late.activate();

  assert.deepStrictEqual(b.copies(), ["B:3", "A:3", "C:3"]);
});

it("drops older releases and abandoned unfinished copies, and keeps young unfinished ones", async () => {
  const b = browser();

  await b.worker("X", "/app").install();
  b.clock.now += 1000;
  await b.worker("B", "/app").install();
  b.clock.now += 1000;
  b.fail("a.js");
  await b.worker("E", "/app").install();
  b.clock.now += 2 * hour;
  b.fail("a.js");
  await b.worker("F", "/app").install();
  b.clock.now += 1000;
  const newest = b.worker("N", "/app");

  await newest.install();
  await newest.activate();

  assert.deepStrictEqual(b.copies(), ["B:3", "F:0", "N:3"]);
});

it("fills another copy when its own was deleted while it was being filled", async () => {
  const b = browser();
  const held = b.hold("b.js");
  const slow = b.worker("A", "/app");
  const filling = slow.install();

  await held.requested;
  b.clock.now += 2 * hour;
  await b.worker("Z", "/app").activate();
  held.free();

  assert.strictEqual(await filling, "installed");
  assert.deepStrictEqual(b.copies(), ["A:3"]);
});
