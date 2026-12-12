// Expo's fingerprint of the native app is the runtime version an update must match. It leaves out
// the version and the build numbers: App Store Connect takes no new build of an approved version, so
// every store release raises it, and that alone must not cut phones off from updates. It keeps the
// update certificate, which a binary pins (fingerprint.test.ts).

/** @type {import("expo/fingerprint").Config} */
module.exports = {
  sourceSkips: ["ExpoConfigVersions", "PackageJsonAndroidAndIosScriptsIfNotContainRun"],
  extraSources: [
    { type: "file", filePath: "updates/certificate.pem", reasons: ["updates certificate"] },
  ],
};
