/**
 * `pnpm swarm <room-url> [options]` — headless Node peers against a room that is already
 * running (a local `wrangler dev`, or any instance you can reach).
 *
 * The harness used by `pnpm test:swarm` (`swarm/run.ts`) starts the Worker itself and also
 * covers the network-drop and forced-relay phases; this CLI is the manual, single-run tool.
 *
 * The room key is read from the invite URL's fragment (`#k=…`) — the same fragment a browser
 * gets — and never sent to the relay.
 *
 * Usage:
 *   pnpm swarm 'http://127.0.0.1:8788/r/<roomId>#k=<key>' \
 *     [--peers 40] [--force-relay] [--duration 30] [--interval 500] [--no-p2p] [--quiet]
 */
import { ROOM_CAPACITY } from '@libcon/protocol';

import { Hub } from './hub.js';
import { Participant } from './participant.js';
import { nodeSocketFactory } from './node-socket.js';
import { readRelayMetrics, roomUrl, type RelayMetrics } from './swarm.js';
import { loopbackWebRtcHub, type WebRtcFactory } from './webrtc.js';

interface Options {
  readonly invite: string;
  readonly peers: number;
  readonly forceRelay: boolean;
  readonly durationSeconds: number;
  readonly intervalMs: number;
  readonly loopback: boolean;
  readonly quiet: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const positional: string[] = [];
  let peers = ROOM_CAPACITY;
  let forceRelay = false;
  let durationSeconds = 10;
  let intervalMs = 500;
  let loopback = true;
  let quiet = false;
  for (const arg of argv) {
    if (arg === '--force-relay' || arg === '--no-p2p') forceRelay = true;
    else if (arg === '--loopback') loopback = true;
    else if (arg === '--no-loopback') loopback = false;
    else if (arg === '--quiet') quiet = true;
    else if (arg.startsWith('--peers=')) peers = Number(arg.slice('--peers='.length));
    else if (arg.startsWith('--duration='))
      durationSeconds = Number(arg.slice('--duration='.length));
    else if (arg.startsWith('--interval=')) intervalMs = Number(arg.slice('--interval='.length));
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else positional.push(arg);
  }
  const invite = positional[0];
  if (!invite) throw new Error('usage: pnpm swarm <room-url#k=key> [--peers 40] [--force-relay]');
  if (!Number.isInteger(peers) || peers < 2) throw new Error('--peers must be an integer >= 2');
  return { invite, peers, forceRelay, durationSeconds, intervalMs, loopback, quiet };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}

export async function runSwarmCli(options: Options): Promise<{
  readonly roomId: string;
  readonly admitted: number;
  readonly paths: Record<string, number>;
  readonly messages: number;
  readonly heard: number;
  readonly errors: readonly string[];
  readonly relay: RelayMetrics | null;
}> {
  const url = new URL(options.invite);
  const roomId = url.pathname.replace(/^.*\/r\//, '').replace(/^.*\/room\//, '');
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const roomKey = hash.get('k');
  if (!roomId) throw new Error('the room URL has no room ID (/r/<roomId>)');
  if (!roomKey) throw new Error('the room URL has no #k=<key> fragment');
  const signalingBase = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`;
  const relayUrl = roomUrl(signalingBase, roomId);

  // One WebRTC stack shared by every peer: the packaged loopback pairs them in this process
  // (no real ICE — the Phase 6 spike picks a real Node implementation). Without it, every
  // peer stays on the relay.
  const webrtc: WebRtcFactory | null = options.loopback ? loopbackWebRtcHub() : null;
  const options_ = { roomId, roomKey, relayUrl, forceRelay: options.forceRelay, webrtc };
  const socketFactory = nodeSocketFactory();
  const paths = { relay: 0, webrtc: 0 } as Record<string, number>;
  const heard: string[] = [];
  const errors: string[] = [];
  const log = (message: string): void => {
    if (!options.quiet) process.stdout.write(`${message}\n`);
  };

  const host = new Hub(
    {
      ...options_,
      displayName: 'swarm-host',
      webSocket: socketFactory,
    },
    {
      onKnock: () => {
        void admitPending();
      },
      onChat: (_from, text) => heard.push(text),
      onError: (code, message) => errors.push(`host: ${code}: ${message}`),
      onPath: (path) => {
        paths[path] = (paths[path] ?? 0) + 1;
      },
    },
  );
  let admitted = 0;
  async function admitPending(): Promise<void> {
    for (const knock of host.lobby) {
      await host.admit(knock.peerId);
      admitted += 1;
      log(`swarm: admitted ${knock.name} (${knock.kind}) — ${admitted} in the room`);
    }
  }

  const peers: Participant[] = [];
  const startedAt = Date.now();
  await host.connect();
  for (let index = 0; index < options.peers - 1; index += 1) {
    const name = `peer-${String(index).padStart(2, '0')}`;
    const peer = new Participant(
      { ...options_, displayName: name, kind: 'node', webSocket: socketFactory },
      {
        onChat: (from, text) => {
          heard.push(text);
          void from;
        },
        onError: (code, message) => errors.push(`${name}: ${code}: ${message}`),
        onPath: (path) => {
          paths[path] = (paths[path] ?? 0) + 1;
        },
      },
    );
    peers.push(peer);
    await peer.connect();
    await peer.knock();
    await sleep(60);
  }
  await waitFor(() => admitted >= options.peers - 1, 60_000, 'the host to admit every peer');
  log(`swarm: ${options.peers} participants joined in ${Date.now() - startedAt} ms`);

  const rounds = Math.max(1, Math.round((options.durationSeconds * 1000) / options.intervalMs));
  let messages = 0;
  for (let round = 1; round <= rounds; round += 1) {
    for (const peer of peers) {
      await peer.chat(`round ${round}`);
      messages += 1;
    }
    await host.chat(`host round ${round}`);
    messages += 1;
    await sleep(options.intervalMs);
  }
  await sleep(300);
  const relay = await readRelayMetrics(signalingBase.replace(/^ws/, 'http')).catch(() => null);
  for (const peer of peers) peer.close();
  host.close();
  return {
    roomId,
    admitted,
    paths: { relay: paths['relay'] ?? 0, webrtc: paths['webrtc'] ?? 0 },
    messages,
    heard: heard.length,
    errors,
    relay,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const options = parseArgs(process.argv.slice(2));
  runSwarmCli(options)
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      process.stdout.write(
        `swarm: ${result.errors.length === 0 ? 'OK' : 'FAIL'} — ${result.admitted} admitted, ${result.messages} sent, ${result.heard} received, ` +
          `path events ${result.paths['webrtc'] ?? 0} webrtc / ${result.paths['relay'] ?? 0} relay\n`,
      );
      process.exit(result.errors.length > 0 ? 1 : 0);
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `swarm: FAIL — ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exit(1);
    });
}
