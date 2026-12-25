// quick-crypto replaces `globalThis.crypto` on iOS and Android. It installs before the router loads
// any other module, so nothing can capture the runtime's missing `crypto` first.
// oxlint-disable-next-line import/no-unassigned-import -- installing is the import's purpose
import "./src/infra/crypto/runtime.ts";
// oxlint-disable-next-line import/no-unassigned-import -- installs textless loggers before any screen builds a runtime
import "./src/infra/telemetry/Logging.ts";
// oxlint-disable-next-line import/no-unassigned-import -- catches errors from the first screen's modules on
import "./src/infra/crashes/catch-uncaught.ts";
import "expo-router/entry";

import { CrashSender } from "./src/infra/crashes/CrashSender.ts";
import { ServiceWorker } from "./src/infra/offline/ServiceWorker.ts";

ServiceWorker.register();

CrashSender.start();
