{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    projects-sdk = {
      url = "github:HaukeSchnau/projects-sdk/v0.5.0";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { nixpkgs, projects-sdk, ... }:
    let
      inherit (nixpkgs) lib;
      forEach = systems: f: lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      linux = [
        "aarch64-linux"
        "x86_64-linux"
      ];
      sdk = projects-sdk;
      toolchain = pkgs: import ./nix/toolchain.nix { inherit pkgs sdk; };
      # The release is JavaScript without native code (ADR 0005). It is built once, on x86_64, and
      # every host runs that bundle with its own Node, so each system's checks test that pairing.
      release = import ./nix/bundle.nix {
        pkgs = nixpkgs.legacyPackages.x86_64-linux;
        inherit sdk;
      };
      # The web app's SQLite, built on x86_64 too and checked in (packages/sqlite-wasm).
      sqliteWasm = import ./nix/sqlite-wasm.nix { pkgs = nixpkgs.legacyPackages.x86_64-linux; };
    in
    {
      # `node` is what a host runs the bundle with.
      packages = forEach linux (
        pkgs:
        {
          node = (toolchain pkgs).nodejs;
        }
        // lib.optionalAttrs (pkgs.stdenv.hostPlatform.system == "x86_64-linux") (
          release // { sqliteWasm = sqliteWasm.build; }
        )
      );

      checks = forEach linux (
        pkgs:
        {
          serverSmoke = import ./nix/server-smoke.nix {
            inherit pkgs sdk;
            inherit (release) bundle;
          };
          closureGuard = import ./nix/closure-guard.nix {
            inherit pkgs sdk;
            inherit (release) bundle;
          };
        }
        // lib.optionalAttrs (pkgs.stdenv.hostPlatform.system == "x86_64-linux") {
          sqliteWasm = sqliteWasm.check;
        }
      );

      devShells = forEach (linux ++ [ "aarch64-darwin" ]) (pkgs: {
        ci = pkgs.mkShellNoCC (
          {
            packages = builtins.attrValues (toolchain pkgs);
          }
          // import ./nix/shell-env.nix { inherit pkgs; }
        );
        # import-eval fetches the private corpus with git over SSH, which srv-2's system profile lacks.
        corpus = pkgs.mkShellNoCC {
          packages = builtins.attrValues (toolchain pkgs) ++ [
            pkgs.git
            pkgs.openssh
          ];
        };
      });
    };
}
