import { vi } from "@effect/vitest";
import { type ErrorBoundaryProps, ExpoRoot, Slot } from "expo-router";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { page, utils, type Locator, type LocatorSelectors } from "vite-plus/test/browser";

// After T3 Code's apps/web/test/render.tsx (MIT, copyright T3 Tools Inc.), with expo-router as the
// test router.

type RouteContext = ComponentProps<typeof ExpoRoot>["context"];

/** Queries are scoped to the container; use `page` for portals such as dialogs. */
export interface Screen extends LocatorSelectors, AsyncDisposable {
  readonly container: HTMLElement;
  readonly locator: Locator;
  /**
   * The pages clicks would have loaded: anchors whose default nothing prevented. The screen
   * prevents it, so the test's frame stays.
   */
  readonly pageLoads: ReadonlyArray<string>;
}

export interface RenderOptions {
  /** The other screens of the test router by path, as `{ anmelden: () => <Text>…</Text> }`. */
  readonly routes?: Readonly<Record<string, ComponentType>>;
  /** What the root layout exports as its `ErrorBoundary`. */
  readonly errorBoundary?: ComponentType<ErrorBoundaryProps>;
  /** The address the app starts at, "/" without one. */
  readonly at?: string;
  /** The root layout's `unstable_settings.anchor`: the page below one opened by its address. */
  readonly anchor?: string;
}

/** expo-router's view of a directory of routes, as Metro's `require.context` hands it. */
function routeContext(
  screens: Readonly<Record<string, ComponentType>>,
  { errorBoundary, anchor }: Pick<RenderOptions, "errorBoundary" | "anchor">,
): RouteContext {
  const modules = new Map(
    Object.entries(screens).map(([path, screen]) => [`./${path}.tsx`, screen]),
  );

  const load = (id: string) => ({
    default: modules.get(id),
    ErrorBoundary: id === "./_layout.tsx" ? errorBoundary : undefined,
    unstable_settings: id === "./_layout.tsx" && anchor !== undefined ? { anchor } : undefined,
  });

  // SAFETY: `RequireContext` also declares a generic call signature, which only `require` itself
  // satisfies; expo-router reads `default` from what `load` returns.
  return Object.assign(load, {
    keys: () => [...modules.keys()],
    resolve: (id: string) => id,
    id: "0",
  }) as RouteContext;
}

/**
 * The steps back the router asks the browser for from now on. The browser takes them a moment later,
 * and one that came after its test had ended would close a page of the next one.
 */
function browserSteps() {
  const asked = vi.spyOn(window.history, "go");
  let taken = 0;
  const take = () => (taken += 1);

  window.addEventListener("popstate", take);

  return {
    allTaken: () => vi.waitUntil(() => taken >= asked.mock.calls.length, { timeout: 5000 }),
    [Symbol.dispose]: () => {
      window.removeEventListener("popstate", take);
      asked.mockRestore();
    },
  };
}

/**
 * Renders `ui` as the app's "/" for one test, under expo-router. Acquire it with `await using` so
 * the tree unmounts, and the frame's address comes back, when the test ends, pass or fail.
 */
export async function render(
  ui: ReactNode,
  { routes = {}, at, ...root }: RenderOptions = {},
): Promise<Screen> {
  const address = window.location.href;
  const container = document.createElement("div");
  const pageLoads: Array<string> = [];
  const steps = browserSteps();

  document.body.append(container);

  const reactRoot = createRoot(container);

  // Registered after React's own listener on the container, so it sees what the handlers did.
  container.addEventListener("click", (event) => {
    const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;

    if (anchor === null || event.defaultPrevented) return;

    pageLoads.push(anchor.getAttribute("href") ?? "");
    event.preventDefault();
  });

  const context = routeContext({ _layout: Slot, index: () => ui, ...routes }, root);

  // The router reads the frame's own address once, as it loads.
  const location = at === undefined ? undefined : new URL(at, window.location.origin);

  reactRoot.render(<ExpoRoot context={context} location={location} />);

  return {
    ...utils.getElementLocatorSelectors(container),
    container,
    locator: page.elementLocator(container),
    pageLoads,
    [Symbol.asyncDispose]: async () => {
      try {
        await steps.allTaken();
      } finally {
        steps[Symbol.dispose]();
        reactRoot.unmount();
        container.remove();
        window.history.replaceState(null, "", address);
      }
    },
  };
}
