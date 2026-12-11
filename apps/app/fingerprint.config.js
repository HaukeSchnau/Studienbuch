// Expo's fingerprint of the native app is the runtime version an update must match, and it tells CI
// whether a commit needs new store builds. Build numbers stay out, since every store build stamps its
// own (app.config.ts). The version stays in, so a new version is a new binary. So does the update
// certificate, which a binary pins: a binary with another one never gets this key's updates.
const { version } = require("./package.json");

/** @type {import("expo/fingerprint").Config} */
module.exports = {
  sourceSkips: ["ExpoConfigVersions", "PackageJsonAndroidAndIosScriptsIfNotContainRun"],
  extraSources: [
    { type: "contents", id: "version", contents: version, reasons: ["version"] },
    { type: "file", filePath: "updates/certificate.pem", reasons: ["updates certificate"] },
  ],
};
