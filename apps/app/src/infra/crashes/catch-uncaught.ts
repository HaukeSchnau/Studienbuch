import { CrashReports } from "./CrashReports.ts";

// Catches what nothing else caught, on iOS and Android. `index.ts` imports it before the router, so
// an error while the app's modules load is caught too. `catch-uncaught.web.ts` is the browser's.

const { caught } = CrashReports.device;

const before = ErrorUtils.getGlobalHandler();

ErrorUtils.setGlobalHandler((error, isFatal) => {
  caught(isFatal === true ? "js-fatal" : "js-error", error);
  before(error, isFatal);
});

/* oxlint-disable anti-slop/no-unknown-parameters -- code can reject with any value, and `CrashReport` reads it. */
/** Hermes's hook for rejections nobody handles, which React Native's types leave out. */
interface RejectionTracker {
  readonly enablePromiseRejectionTracker?: (options: {
    readonly allRejections: boolean;
    readonly onUnhandled: (id: number, reason: unknown) => void;
  }) => void;
}

// In development React Native tracks them itself, for its red box, and there is one tracker.
if (!__DEV__) {
  const hermes: RejectionTracker | null = HermesInternal;

  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_, reason) => caught("rejection", reason),
  });
}
/* oxlint-enable anti-slop/no-unknown-parameters */
