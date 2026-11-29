# 11. Frontend: SvelteKit + adapter-cloudflare, Svelte 5 runes

## Context

The app is browser-first, server-light, and must stay free to host on Cloudflare. Later
phases need real routes (invite links), prerendering and one deployable unit.

## Decision

Build the frontend with **SvelteKit 3 on Svelte 5 runes**, deployed through
**`@sveltejs/adapter-cloudflare`**. App and API ship together as one Cloudflare deployment;
workerd runs the same code locally that runs in production.

## Consequences

- One build artefact (`apps/web/.svelte-kit/cloudflare`) serves assets and SSR; no separate
  Pages project configuration to drift.
- The origin must be runtime configuration, not build configuration, so previews and
  custom domains share one artefact (see ADR 13).
- Phase 0 pins the stable major versions and records the toolchain in `README.md`.
