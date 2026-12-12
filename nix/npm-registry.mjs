// Serves the directory nix/npm-registry.nix builds on 127.0.0.1, so `pnpm install` inside the
// build sandbox fetches each tarball from the Nix store at the URL it would ask registry.npmjs.org
// for. Prints the port once it listens.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

const [root] = process.argv.slice(2);

NodeHttp.createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://registry").pathname);
  NodeFS.createReadStream(NodePath.join(root, path))
    .on("error", () => response.writeHead(404).end())
    .pipe(response);
}).listen(0, "127.0.0.1", function () {
  console.log(this.address().port);
});
