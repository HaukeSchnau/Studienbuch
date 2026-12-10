// Keeps copies of the last two releases under /app/: a start without network opens the newest,
// and a tab still running the one before keeps loading its chunks after a deploy. The build
// writes the release's files over the placeholder (precache.mts), so each release changes these
// bytes and the browser installs its worker. Without that step the worker does nothing.
const release = "__PRECACHE__";

const prefix = "studienbuch-app-";
const patience = 3000;

const built = release instanceof Object;

// The scope is `/app`, so a bare `/app` starts offline too (ServiceWorker.ts).
const base = new URL(self.registration.scope).pathname.replace(/\/$/u, "");
const root = new URL(`${base}/`, self.location.origin);
const shell = new URL("index.html", root).href;

// Builds before that registered `/app/`, which ServiceWorker.ts unregisters. Until it has, a worker
// of that registration keeps no copies and unregisters it, so only one registration writes them.
const retired = self.registration.scope.endsWith("/");

const isOurs = (url) => {
  const { origin, pathname } = new URL(url);

  return origin === self.location.origin && (pathname === base || pathname.startsWith(`${base}/`));
};

// One cache per release, named `<prefix><install time>-<version>`, so the names sort by age.
const releaseCaches = () =>
  caches.keys().then((names) => names.filter((name) => name.startsWith(prefix)).sort());

const installedAt = (name) => Number(name.slice(prefix.length).split("-")[0]);

const isOwn = (name) => name.endsWith(`-${release.version}`);

// `addAll` stores all of a release's files or none, so a cache that has the shell holds its whole
// release. One without it belongs to an install that failed, was stopped, or is still filling it.
const shellOf = (name) => caches.match(shell, { cacheName: name });

// Unfinished caches older than this are taken for abandoned. Should one still be filling, its
// install finds its copy gone and fills another (install).
const unfinishedFor = 60 * 60 * 1000;

/** The shell of this release's newest complete copy. */
const ownShell = async () => {
  for (const name of (await releaseCaches()).filter(isOwn).reverse()) {
    const copy = await shellOf(name);

    if (copy !== undefined) return copy;
  }

  return undefined;
};

// Fills a fresh copy unless a complete one exists. A copy deleted while it was being filled stays
// empty, so the install fills another, whose new name is too young for anything to delete.
const install = async () => {
  if ((await ownShell()) !== undefined) return;

  const name = `${prefix}${Date.now()}-${release.version}`;

  await (await caches.open(name)).addAll(release.files.map((file) => new URL(file, root).href));

  if ((await shellOf(name)) === undefined) await install();
};

self.addEventListener("install", (event) => {
  if (!built) return;

  event.waitUntil((retired ? Promise.resolve() : install()).then(() => self.skipWaiting()));
});

// Keeps every copy of this release, the newest complete copy of an older release, and whatever is
// newer than that, which a later install may have filled before this worker activates. Drops older
// complete copies and abandoned unfinished ones.
const prune = async () => {
  const names = await releaseCaches();
  const complete = [];

  for (const name of names) {
    if ((await shellOf(name)) !== undefined) complete.push(name);
  }

  const own = complete.findLast(isOwn);
  const previous = complete.findLast((name) => !isOwn(name) && own !== undefined && name < own);

  const outdated = (name) =>
    complete.includes(name)
      ? !isOwn(name) && previous !== undefined && name < previous
      : installedAt(name) < Date.now() - unfinishedFor;

  await Promise.all(names.filter(outdated).map((name) => caches.delete(name)));
};

self.addEventListener("activate", (event) => {
  event.waitUntil(
    retired ? self.registration.unregister() : prune().then(() => self.clients.claim()),
  );
});

const fromCopies = async (request) => {
  for (const name of (await releaseCaches()).reverse()) {
    const copy = await (await caches.open(name)).match(request, { ignoreSearch: true });

    if (copy !== undefined) return copy;
  }

  return undefined;
};

const withPatience = (request) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("the server keeps the page waiting")),
      patience,
    );

    fetch(request).then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

// A navigation asks the server first, so an online start gets the release it serves, which its
// ETags keep fresh. Every other file is named by its content and comes from a copy.
const navigate = async (request) => {
  // A retired worker kept no copy of its own, so it opens the newest release it finds.
  const copy = retired ? fromCopies(shell) : ownShell();

  try {
    const response = await withPatience(request);

    // A proxy's error page while the server restarts is worse than the last release.
    return response.status >= 500 ? ((await copy) ?? response) : response;
  } catch {
    return (await copy) ?? Response.error();
  }
};

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (!built || request.method !== "GET" || !isOurs(request.url)) return;

  event.respondWith(
    request.mode === "navigate"
      ? navigate(request)
      : fromCopies(request).then((copy) => copy ?? fetch(request)),
  );
});
