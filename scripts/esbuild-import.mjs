/**
 * Shared bundling helper for scripts.
 *
 * Workspace packages are TypeScript source with no build step, so scripts that need one of
 * them bundle it with esbuild first. The output is ESM targeting Node: Vite's dev server
 * requires `module.register` to load `.ts` files synchronously (no top-level await), which
 * esbuild does not emit for a library bundle.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Bundle a TypeScript entry point and import the result.
 *
 * @param {string} entry absolute path to the entry module
 * @param {Record<string, string>} plugins extra esbuild plugins
 * @returns {Promise<Record<string, unknown>>}
 */
export async function importBundled(entry, plugins = {}) {
  const require = createRequire(path.join(ROOT, 'package.json'));
  const esbuild = require('esbuild');
  const built = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    write: false,
    sourcemap: 'inline',
    logLevel: 'silent',
    // CommonJS dependencies (werift's DNS stack) call `require` at runtime; ESM output needs
    // a real one rather than esbuild's throwing shim.
    banner: {
      js: "import { createRequire as __libconRequire } from 'node:module'; const require = __libconRequire(import.meta.url);",
    },
    plugins: Object.entries(plugins).map(([name, contents]) => ({
      name,
      setup(build) {
        build.onResolve(
          { filter: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) },
          (args) => ({
            path: args.path,
            namespace: 'virtual',
          }),
        );
        build.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({
          contents,
          loader: 'js',
        }));
      },
    })),
  });
  const code = built.outputFiles[0]?.text ?? '';
  // A real file, not a `data:` URL: the bundle's own `import.meta.url` must be a file URL
  // (the require shim above calls `createRequire` on it), and a dynamic import inside the
  // bundle resolves from this directory's `node_modules` upward, as any source file would.
  const outDir = path.join(ROOT, '.cache', 'esbuild-import');
  mkdirSync(outDir, { recursive: true });
  const outfile = path.join(
    outDir,
    `${path.basename(entry, path.extname(entry))}-${process.pid}-${Date.now()}.mjs`,
  );
  writeFileSync(outfile, code);
  return import(pathToFileURL(outfile).href);
}

/** Import a bundled workspace package by its source directory. */
export function importPackage(relativeDir) {
  return importBundled(path.join(ROOT, relativeDir, 'src/index.ts'));
}

export { pathToFileURL };
