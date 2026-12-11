// The build's Emscripten module, with the export of Multiple Ciphers that wraps a VFS in its
// encrypting one. sqlite-api.js of `@journeyapps/wa-sqlite` drives the rest.
export default function ModuleFactory(config: { readonly locateFile: () => string }): Promise<{
  ccall(
    name: "sqlite3mc_vfs_create",
    returns: "number",
    args: ["string", "number"],
    values: [string, number],
  ): number;
}>;
