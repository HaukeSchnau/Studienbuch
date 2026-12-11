# The web app's SQLite: PowerSync's wa-sqlite with SQLite3 Multiple Ciphers, as its `mc-` build,
# without PowerSync's core extension, which the app never loads. That takes the wasm from 592 KB to
# 436 KB gzip. The release's own Makefile builds it, with PowerSync's core archive left out.
# packages/sqlite-wasm holds the output, and `check` proves that it is this build.
{ pkgs }:
let
  # The release of `@journeyapps/wa-sqlite` whose sqlite-api.js and VFS drive this build, so it
  # moves with that package's catalog entry. `check` compares the two.
  version = "2.0.11";

  waSqlite = pkgs.fetchFromGitHub {
    owner = "powersync-ja";
    repo = "wa-sqlite";
    rev = "v${version}";
    hash = "sha256-rNnds6l/g+s/WcfavUu7bsGxD9a2dNRN9WHjdhZGghs=";
  };

  # MC_SQLITE_VERSION and BASE_SQLITE_VERSION in that release's Makefile.
  multipleCiphers = pkgs.fetchurl {
    url = "https://github.com/utelle/SQLite3MultipleCiphers/releases/download/v2.3.3/sqlite3mc-2.3.3-sqlite-3.53.0-amalgamation.zip";
    hash = "sha256-T6nv1OwZtPgYGOslHZl6OmfVvFk5JAofCcpPKD/rEsk=";
  };

  # EXTENSION_FUNCTIONS_URL in the Makefile, which also checks its SHA3.
  extensionFunctions = pkgs.fetchurl {
    url = "https://www.sqlite.org/contrib/download/extension-functions.c?get=25";
    name = "extension-functions.c";
    hash = "sha256-mRtA/osnme3CFfcmC4kPFKgzUSydmJaqCAiRMw/+QFI=";
  };

  files = [
    "mc-wa-sqlite.mjs"
    "mc-wa-sqlite.wasm"
  ];

  build = pkgs.stdenvNoCC.mkDerivation {
    pname = "wa-sqlite-mc";
    inherit version;
    src = waSqlite;

    nativeBuildInputs = [
      pkgs.emscripten
      pkgs.gnumake
      pkgs.jq
      pkgs.openssl
      pkgs.unzip
    ];

    buildPhase = ''
      runHook preBuild

      # emcc writes the libraries it builds into its cache.
      export EM_CACHE=$TMPDIR/emscripten-cache
      cp -r ${pkgs.emscripten}/share/emscripten/cache $EM_CACHE
      chmod -R u+w $EM_CACHE

      # Where the Makefile's download rules put the sources. The amalgamation's own sqlite3.h stands
      # in for the one PowerSync generates from SQLite's tarball of the same release.
      mkdir -p cache deps/version-3.53.0
      cp ${extensionFunctions} cache/extension-functions.c
      unzip -q ${multipleCiphers} sqlite3mc_amalgamation.c sqlite3.h -d deps/version-3.53.0

      make dist/mc-wa-sqlite.mjs POWERSYNC_STATIC_FILES= POWERSYNC_EXPORTED_FUNCTIONS=

      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      mkdir $out
      cp ${pkgs.lib.concatMapStringsSep " " (file: "dist/${file}") files} $out/
      runHook postInstall
    '';

    dontFixup = true;
  };

  # Only the two files, so the package's other files change nothing here.
  checkedIn = pkgs.lib.fileset.toSource {
    root = ../packages/sqlite-wasm;
    fileset = pkgs.lib.fileset.unions (map (file: ../packages/sqlite-wasm + "/${file}") files);
  };
in
{
  inherit build;

  check = pkgs.runCommand "sqlite-wasm-check" { } ''
    for file in ${toString files}; do
      if ! cmp -s ${build}/$file ${checkedIn}/$file; then
        echo "packages/sqlite-wasm/$file is not what nix/sqlite-wasm.nix builds." >&2
        echo "Run \`vp run update\` in packages/sqlite-wasm and commit the result." >&2
        exit 1
      fi
    done
    if ! grep -qxF '  "@journeyapps/wa-sqlite": ${version}' ${../pnpm-workspace.yaml}; then
      echo "The catalog's @journeyapps/wa-sqlite is not ${version}, the release nix/sqlite-wasm.nix builds." >&2
      echo "Move \`version\` and the source hash there, then run \`vp run update\` in packages/sqlite-wasm." >&2
      exit 1
    fi
    touch $out
  '';
}
