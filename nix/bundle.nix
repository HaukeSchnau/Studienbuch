# The release: one architecture-independent JS bundle (ADR 0005, hosting.md section 2). `deps`
# installs the workspace once per lockfile, each build filters its source to its own package and the
# workspace packages it depends on, and `bundle` only puts the three outputs side by side.
{ pkgs, sdk }:
let
  inherit (pkgs) lib stdenvNoCC;
  inherit (import ./toolchain.nix { inherit pkgs sdk; }) nodejs bun;
  fs = lib.fileset;
  root = ../.;

  # The packages that package.json's `workspaces` (`apps/*` and `packages/*`) match.
  packageDirs =
    lib.concatMap
      (
        parent:
        lib.pipe (builtins.readDir (root + "/${parent}")) [
          (lib.filterAttrs (
            name: type: type == "directory" && builtins.pathExists (root + "/${parent}/${name}/package.json")
          ))
          lib.attrNames
          (map (name: "${parent}/${name}"))
        ]
      )
      [
        "apps"
        "packages"
      ];

  manifest = dir: lib.importJSON (root + "/${dir}/package.json");
  dirOfPackage = lib.listToAttrs (map (dir: lib.nameValuePair (manifest dir).name dir) packageDirs);

  # A package's directory and those of the workspace packages it depends on, transitively.
  withWorkspaceDeps =
    dir:
    let
      direct =
        dir:
        let
          package = manifest dir;
        in
        lib.mapAttrsToList (name: _: dirOfPackage.${name}) (
          lib.filterAttrs (_: lib.hasPrefix "workspace:") (
            package.dependencies or { } // package.devDependencies or { }
          )
        );
      grow =
        dirs:
        let
          next = lib.unique (dirs ++ lib.concatMap direct dirs);
        in
        if next == dirs then dirs else grow next;
    in
    grow [ dir ];

  # Tests never reach a build, so changing one rebuilds nothing.
  isTest =
    file:
    lib.any (suffix: lib.hasSuffix suffix file.name) [
      ".test.ts"
      ".test.tsx"
      ".bench.ts"
    ];

  # The app's tests alone read this file; Metro builds the app. The web's vite.config.ts builds it.
  testSetup = root + "/apps/app/vite.config.ts";

  sourceFor =
    dir:
    fs.toSource {
      inherit root;
      fileset = fs.unions (
        [
          (root + "/package.json")
          (root + "/tsconfig.base.json")
        ]
        ++ map (dir: fs.difference (fs.fileFilter (file: !isTest file) (root + "/${dir}")) testSetup) (
          withWorkspaceDeps dir
        )
      );
    };

  # What `bun install` reads: the lockfile, the install settings, and the fields of each
  # package.json that name dependencies. A changed script or export then installs nothing again.
  installFields = [
    "name"
    "version"
    "dependencies"
    "devDependencies"
    "optionalDependencies"
    "peerDependencies"
    "peerDependenciesMeta"
    "bin"
    "workspaces"
    "overrides"
    "patchedDependencies"
    "trustedDependencies"
  ];
  installManifest =
    dir:
    pkgs.writeText "package.json" (
      builtins.toJSON (lib.filterAttrs (field: _: lib.elem field installFields) (manifest dir))
    );
  depsSource =
    pkgs.runCommand "studienbuch-deps-source"
      {
        settings = fs.toSource {
          inherit root;
          fileset = fs.unions [
            (root + "/bun.lock")
            (root + "/bunfig.toml")
            (fs.maybeMissing (root + "/patches"))
          ];
        };
      }
      ''
        cp -r $settings $out
        chmod -R u+w $out
        ${lib.concatMapStrings (dir: ''
          mkdir -p $out/${dir}
          cp ${installManifest dir} $out/${dir}/package.json
        '') ([ "." ] ++ packageDirs)}
      '';

  # The bundle builds on x86_64 Linux alone, so these are that platform's packages, not every one's.
  bunDeps = (pkgs.callPackage "${sdk}/lib/fetch-bun-deps.nix" { }) {
    pname = "studienbuch";
    version = "0.0.0";
    src = depsSource;
    os = "linux";
    cpu = "x64";
    hash = "sha256-v9Kap5pCkovg/XIQFID1ug7gMerWGn0Df/J9MdP0h2k=";
  };

  # Every workspace package's node_modules, installed by Bun from `bunDeps`.
  deps = stdenvNoCC.mkDerivation {
    name = "studienbuch-deps";
    src = depsSource;
    inherit bunDeps;
    nativeBuildInputs = [
      (pkgs.callPackage "${sdk}/lib/bun-config-hook.nix" { })
      nodejs
    ];
    dontBuild = true;
    dontFixup = true;
    installPhase = ''
      for dir in . ${toString packageDirs}; do
        if [ -d "$dir/node_modules" ]; then
          mkdir -p "$out/$dir"
          mv "$dir/node_modules" "$out/$dir/"
        fi
      done
    '';
  };

  # Runs a package's own build script with the installed workspace beside its sources.
  build =
    {
      name,
      dir,
      script,
      install,
      env ? { },
    }:
    stdenvNoCC.mkDerivation {
      inherit name env;
      src = sourceFor dir;
      nativeBuildInputs = [
        nodejs
        bun
      ];
      # Fixup would point shebangs at this system's Node, and the bundle must reference nothing.
      dontFixup = true;
      configurePhase = ''
        runHook preConfigure
        for dir in . ${toString (withWorkspaceDeps dir)}; do
          if [ -d "${deps}/$dir/node_modules" ]; then
            cp -a --reflink=auto "${deps}/$dir/node_modules" "$dir/"
            # Tools keep caches there, such as Vite's `.vite`.
            chmod u+w "$dir/node_modules"
          fi
        done
        export HOME=$TMPDIR
        runHook postConfigure
      '';
      buildPhase = ''
        runHook preBuild
        cd ${dir}
        bun run ${script}
        runHook postBuild
      '';
      installPhase = ''
        runHook preInstall
        ${install}
        runHook postInstall
      '';
    };

  serverBuild = build {
    name = "studienbuch-server";
    dir = "apps/server";
    script = "build";
    install = ''
      mkdir -p $out/server
      cp -r dist/. $out/server/
      cp -r migrations $out/migrations
    '';
  };

  webBuild = build {
    name = "studienbuch-web";
    dir = "apps/web";
    script = "build";
    install = "cp -r dist/client $out";
  };

  appWebBuild = build {
    name = "studienbuch-app-web";
    dir = "apps/app";
    script = "build:web";
    env = {
      CI = "1";
      EXPO_NO_TELEMETRY = "1";
      EXPO_OFFLINE = "1";
    };
    install = "cp -r dist $out";
  };

  # What a host runs with its own Bun: `bun server/main.mjs`, with `migrations/`, `web/` and
  # `app/` beside `server/`, where main.ts looks for them.
  bundle = pkgs.runCommand "studienbuch-bundle" { } ''
    mkdir $out
    cp -r ${serverBuild}/. $out/
    cp -r ${webBuild} $out/web
    cp -r ${appWebBuild} $out/app
  '';
in
{
  inherit
    deps
    serverBuild
    webBuild
    appWebBuild
    bundle
    ;
}
