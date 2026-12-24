// wa-sqlite ships no types for its example VFS. Metro turns a wasm import into the asset's URL.
declare module "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js" {
  import type * as WaSqlite from "@journeyapps/wa-sqlite";

  type Module = Parameters<typeof WaSqlite.Factory>[0];

  interface Pool extends Omit<SQLiteVFS, "close"> {
    close(): Promise<void>;
    isReady(): Promise<boolean>;
    getCapacity(): number;
    addCapacity(count: number): Promise<number>;
    jAccess(name: string, flags: number, found: DataView): number;
    jDelete(name: string, syncDirectory: number): number;
  }

  export const AccessHandlePoolVFS: {
    new (directory: string, module: Module): Pool;
    create(directory: string, module: Module): Promise<Pool>;
  };
}

// Metro's registry behind `import.meta.url` (import-meta-shim.ts).
declare var __ExpoImportMetaRegistry: { url: string } | undefined;

declare module "*.wasm" {
  const url: string;
  export default url;
}
