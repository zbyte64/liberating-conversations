/**
 * Preload that teaches Vite how to resolve `cloudflare:workers` during a build.
 *
 * `@sveltejs/adapter-cloudflare` leaves that module unresolved while building (its
 * prerender guard throws on purpose) and relies on a post-build string pass that only
 * rewrites files inside its own server output directory. When the import ends up in a
 * shared chunk outside that directory, the emitted Worker keeps an unresolvable
 * `cloudflare:workers` and fails at runtime.
 *
 * This plugin maps the specifier (with or without the adapter's random query) to itself
 * marked `external`, so every emitted reference is a plain
 * `import { env } from "cloudflare:workers"` — what workerd provides.
 *
 * Loaded with `--import` and relies on Vite's native config loader.
 */
const EXTERNAL = { id: 'cloudflare:workers', external: true };
const isWorkersModule = (id) =>
  typeof id === 'string' &&
  (id === 'cloudflare:workers' ||
    id.startsWith('cloudflare:workers?') ||
    /virtual-cloudflare-workers(\.js)?(\?.*)?$/.test(id));

const shim = () => ({
  name: 'libcon:cloudflare-workers-shim',
  enforce: 'pre',
  resolveId: (id) => (isWorkersModule(id) ? EXTERNAL : null),
  // Never let another plugin try to load the module.
  load: (id) => (isWorkersModule(id) ? { code: '', map: null, moduleSideEffects: false } : null),
});

try {
  const vite = await import('vite');
  if (typeof vite.resolveConfig === 'function' && typeof vite.createServer === 'function') {
    const originalResolveConfig = vite.resolveConfig;
    vite.resolveConfig = async (...args) => {
      const config = await originalResolveConfig(...args);
      config.plugins = [shim(), ...(config.plugins ?? [])];
      return config;
    };
    const originalCreateServer = vite.createServer;
    vite.createServer = async (...args) => {
      const server = await originalCreateServer(...args);
      server.config.plugins = [shim(), ...(server.config.plugins ?? [])];
      return server;
    };
  }
} catch {
  // Not running inside Vite; nothing to patch.
}

export default shim;
