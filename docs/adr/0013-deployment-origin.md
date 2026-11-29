# 13. Distribution: public instance, self-hosting, one origin variable

## Context

The public instance runs on a project-owned domain, and anyone must be able to self-host on
their own Cloudflare account. Invite links carry the origin, so links generated on a
preview deployment, a custom domain or a self-hosted instance must all be correct — from
the **same** build.

## Decision

- The production target is the project's own domain, recorded only in deploy configuration
  and documentation, never in code.
- The public origin comes from exactly **one** variable, **`PUBLIC_ORIGIN`**, supplied at
  deploy time (and in `apps/web/.dev.vars` for local dev).
- The app resolves the origin per request: `PUBLIC_ORIGIN`, then the platform origin, then
  the incoming request's own origin. Nothing about a hostname is compiled in.
- `pnpm check:origin` enforces this: it fails if the production domain appears in
  source/config outside the documented locations, and it proves that the same build output
  serves two different `PUBLIC_ORIGIN` values with nothing else changed.

## Consequences

- Deploying the same artefact under a second domain works by changing one variable.
- Invite links, the bridge and the signaling client use relative helpers built from the
  resolved origin, so they work against any instance.
- The CI preview deploy passes its own preview URL as `PUBLIC_ORIGIN`, so previews produce
  working invite links without a rebuild.
