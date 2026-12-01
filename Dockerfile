# One container serving the built app and the real Room Durable Object in workerd — the same
# entry `scripts/test-server.mjs` runs for the Playwright suite, so a browser's WebSocket to
# `ws://<origin>/room/<id>` reaches the room's real code on a single origin. See compose.yaml
# and docs/adr/0025-same-origin-signaling-and-local-origins.md for why one process.
#
# The runtime needs the dev dependencies (wrangler/workerd, esbuild), the `scripts/` tree and
# the signaling Worker's TypeScript source (the staged entry imports the room class directly),
# so dependencies are not pruned.
FROM node:22-bookworm-slim
# workerd (`wrangler dev`) refuses to start without system CA certificates: bookworm-slim has
# none, and its TLS configuration fails with "No CA certificates were loaded from the system".
# openssl generates the self-signed TLS certificate the container serves with (`--https`): a
# LAN device needs a secure context for Web Crypto, and plain HTTP gives it none.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@11.28.11 --activate
WORKDIR /app

# Manifests first: `pnpm install` is cached across source edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY workers/signaling/package.json workers/signaling/
COPY packages/agent-peer/package.json packages/agent-peer/
COPY packages/engine/package.json packages/engine/
COPY packages/mcp-bridge/package.json packages/mcp-bridge/
COPY packages/protocol/package.json packages/protocol/
COPY packages/structures/package.json packages/structures/
COPY packages/transport/package.json packages/transport/
COPY spec/conformance/package.json spec/conformance/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

EXPOSE 4173
CMD ["node", "scripts/test-server.mjs", "--port", "4173", "--ip", "0.0.0.0", "--https"]
