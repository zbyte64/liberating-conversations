/** Types for `esbuild-import.mjs`, so TypeScript callers (the e2e agent peer) are checked. */
export { pathToFileURL } from 'node:url';

/** The repository root. */
export const ROOT: string;

/** Bundle a TypeScript entry point with esbuild and import the result. */
export function importBundled(
  entry: string,
  plugins?: Record<string, string>,
): Promise<Record<string, unknown>>;

/** Bundle and import a workspace package's `src/index.ts`, by its directory under the root. */
export function importPackage(relativeDir: string): Promise<Record<string, unknown>>;
