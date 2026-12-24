// The register of export formats' data, which `studienbuch:export-format` in vite.config.ts writes
// from `@stu/core`'s registry when the site builds, so the page carries none of the registry's code.
declare module "virtual:export-format" {
  export const version: number;
  export const summary: string;
  export const tables: ReadonlyArray<{ readonly name: string; readonly holds: string }>;
  /** Where the site serves this release's JSON Schema, the export's `schema.json` byte for byte. */
  export const schemaPath: string;
}
