import { CrashReport } from "./CrashReport.ts";
import { CrashReports } from "./CrashReports.ts";

// Catches what nothing else caught, in the browser. Only the app's bundle holds it: the start page,
// the Impressum and the privacy notice are another build (apps/web) and catch nothing.

const { caught } = CrashReports.device;

window.addEventListener("error", ({ error, filename, lineno, colno }) => {
  if (error !== null && error !== undefined) return caught("js-error", error);

  // The database worker's errors arrive without the error itself, as do the browser's own notices,
  // such as ResizeObserver's, which name no file of ours.
  const place = { where: filename, line: lineno, col: colno };

  return CrashReport.framesOf([place]).length === 0 ? undefined : caught("js-error", null, [place]);
});

window.addEventListener("unhandledrejection", (event) => caught("rejection", event.reason));
