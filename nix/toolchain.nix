# Bun and Node come from projects-sdk's shared toolchain; this adds Studienbuch's own tools. `sdk`
# is the projects-sdk source: the flake's input or devenv's `inputs.projectSdk`.
{ pkgs, sdk }:
import "${sdk}/lib/toolchain.nix" {
  inherit pkgs;
  root = ../.;
  realNode = true;
}
// {
  # Dev, CI, previews, beta and prod run the same major version.
  postgresql = pkgs.postgresql_18;
  # check:changed takes a lock per host around each typecheck. macOS has no flock(1) of its own.
  flock = pkgs.flock;
  # The app's PDF tests read their files back with pdftotext, as a viewer would.
  poppler-utils = pkgs.poppler-utils;
}
// pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
  # The bucket in dev, and in the tests of the S3 adapter and serverSmoke. nixpkgs has no Garage for
  # macOS, and naming it there fails the CI shell that builds for TestFlight.
  garage = pkgs.garage_2;
}
