// wa-sqlite ships no types for its example VFS. Metro turns a wasm import into the asset's URL.
declare module "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js" {
  import type * as WaSqlite from "@journeyapps/wa-sqlite";

  export const AccessHandlePoolVFS: {
    create(
      directory: string,
      module: Parameters<typeof WaSqlite.Factory>[0],
    ): Promise<
      Omit<SQLiteVFS, "close"> & {
        close(): Promise<void>;
        jAccess(name: string, flags: number, found: DataView): number;
        jDelete(name: string, syncDirectory: number): number;
      }
    >;
  };
}

// Metro's registry behind `import.meta.url` (import-meta-shim.ts).
declare var __ExpoImportMetaRegistry: { url: string } | undefined;

declare module "*.wasm" {
  const url: string;
  export default url;
}
