# The npm packages pnpm-lock.yaml names, as a directory laid out like registry.npmjs.org's tarball
# URLs. Each tarball is a fetch of its own, checked against the integrity the lockfile records, so a
# lockfile change needs no hash written down and fetches only the packages it adds.
{
  lib,
  fetchurl,
  linkFarm,
}:
{
  lockfile,
  # Which platform's native packages to fetch, as in pnpm's `supportedArchitectures`.
  os,
  cpu,
  libc,
}:
let
  lines = lib.splitString "\n" (builtins.readFile lockfile);

  # pnpm writes the lockfile of its own version first when `packageManager` pins one, and the
  # project's lockfile after the last `---`.
  separator = lib.lists.findFirstIndex (line: line == "---") null (lib.reverseList lines);
  project =
    if separator == null then lines else lib.sublist (lib.length lines - separator) separator lines;

  # `packages:` lists every package once, an entry per blank-line separated block, before `snapshots:`.
  indexOf = line: lib.lists.findFirstIndex (l: l == line) (lib.length project) project;
  start = indexOf "packages:" + 1;
  section = lib.sublist start (indexOf "snapshots:" - start) project;
  blocks = lib.filter (block: block != "") (
    map (lib.removePrefix "\n") (lib.splitString "\n\n" (lib.concatStringsSep "\n" section))
  );

  parse =
    block:
    let
      keyLine = lib.head (lib.splitString "\n" block);
      key = lib.removeSuffix ":" (lib.removePrefix "  " keyLine);
      id = lib.removeSuffix "'" (lib.removePrefix "'" key);
      nameAndVersion = builtins.match "(@?[^@]+)@(.+)" id;
      name = lib.elemAt nameAndVersion 0;
      version = lib.elemAt nameAndVersion 1;
      field = attribute: builtins.match ".*\n    ${attribute}: ([^\n]*).*" block;
      resolution = field "resolution";
      integrity = builtins.match "\\{integrity: ([^,}]+)}" (lib.head resolution);
      list =
        attribute:
        let
          value = field attribute;
        in
        if value == null then
          [ ]
        else
          map (item: lib.removeSuffix "'" (lib.removePrefix "'" item)) (
            lib.splitString ", " (lib.removeSuffix "]" (lib.removePrefix "[" (lib.head value)))
          );
      path = "${name}/-/${lib.last (lib.splitString "/" name)}-${version}.tgz";
    in
    assert lib.assertMsg (nameAndVersion != null && resolution != null && integrity != null)
      "nix/npm-registry.nix fetches npm registry packages by their integrity, and pnpm-lock.yaml resolves ${key} another way";
    {
      inherit path;
      os = list "os";
      cpu = list "cpu";
      libc = list "libc";
      tarball = fetchurl {
        url = "https://registry.npmjs.org/${path}";
        hash = lib.head integrity;
      };
    };

  # npm's rule for `os`, `cpu` and `libc`: a `!` entry excludes, and any other entry must match.
  allows =
    wanted: entries:
    let
      excluded = map (lib.removePrefix "!") (lib.filter (lib.hasPrefix "!") entries);
      included = lib.filter (entry: !lib.hasPrefix "!" entry) entries;
    in
    !lib.elem wanted excluded && (included == [ ] || lib.elem wanted included);

  packages = lib.filter (
    package: allows os package.os && allows cpu package.cpu && allows libc package.libc
  ) (map parse blocks);
in
linkFarm "studienbuch-npm-registry" (
  map (package: {
    name = package.path;
    path = package.tarball;
  }) packages
)
