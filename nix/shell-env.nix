# Variables that CI's shell (flake.nix) and the dev shell (devenv.nix) both set.
{ pkgs }:
pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
  # apps/app's browser tests run headless Chromium, and in CI Firefox too, through Playwright, which
  # the catalog pins to nixpkgs' version. Headless Chromium is the headless shell, so the full browser, WebKit and
  # ffmpeg stay out: 1.4 GB instead of 2.4 GB.
  PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers.override {
    withChromium = false;
    withWebkit = false;
    withFfmpeg = false;
  };
  # CI's nightly `test-clock-ahead` (.calder/ci.ts) preloads it to move Node's clock, and the dev
  # shell has it so the step's command runs here too. The multithreaded build, for Node's threads.
  LIBFAKETIME = "${pkgs.libfaketime}/lib/libfaketimeMT.so.1";
  # apps/app/vite.config.ts preloads it into the test Firefox, whose profile then never syncs to disk.
  LIBEATMYDATA = "${pkgs.libeatmydata}/lib/libeatmydata.so";
}
