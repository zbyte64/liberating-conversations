/**
 * The durable bridge (contract §4): a sealed state file that resumes the same room, the host's
 * identity moving to a fresh socket, relay reconnects, and the usage counters.
 */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { planForStructure } from '@libcon/agent-peer';
import { HOST_CAPABILITIES, seatHash } from '@libcon/engine';
import type { SocketFactory, SocketLike } from '@libcon/transport';

import { fakeRoom, type ClientSocket } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import { serveHttp, type BridgeHttpServer } from '../src/http.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer, type BridgePersistence } from '../src/peer.js';
import {
  defaultKeyFilePath,
  openBridgeState,
  readKeyFile,
  readStateFile,
  saveBridgeState,
  writeKeyFile,
  type BridgeStateMode,
  type LoadedBridgeState,
} from '../src/state.js';
import { agreeFrame } from './frame.js';

type DurableInvite = BridgeInvite & { readonly roomKey: string };

function inviteOf(roomId: string): DurableInvite {
  return {
    roomId,
    roomKey: 'a'.repeat(43),
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

interface Paths {
  readonly dir: string;
  readonly statePath: string;
  readonly keyPath: string;
}

async function tempPaths(): Promise<Paths> {
  const dir = await mkdtemp(path.join(tmpdir(), 'libcon-bridge-'));
  const statePath = path.join(dir, 'room.json');
  return { dir, statePath, keyPath: defaultKeyFilePath(statePath) };
}

function persistenceFor(
  paths: Paths,
  invite: DurableInvite,
  mode: BridgeStateMode,
  saved?: BridgePersistence['saved'],
): BridgePersistence {
  return {
    ...(saved !== undefined ? { saved } : {}),
    write: async (state, log) => {
      await saveBridgeState({
        statePath: paths.statePath,
        roomId: invite.roomId,
        roomKey: invite.roomKey,
        mode,
        state,
        log,
        at: Date.now(),
      });
    },
  };
}

async function loadSaved(paths: Paths): Promise<LoadedBridgeState> {
  const file = await readStateFile(paths.statePath);
  if (file === null) throw new Error('test: state file was not written');
  const key = await readKeyFile(paths.keyPath);
  return openBridgeState(file, key);
}

async function until(predicate: () => boolean, timeoutMs = 30_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('test: timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Capture every socket a bridge opens while still using the shared in-process relay. */
function captureSockets(factory: SocketFactory, sockets: ClientSocket[]): SocketFactory {
  return (url) => {
    const socket = factory(url);
    sockets.push(socket as unknown as ClientSocket);
    return socket;
  };
}

describe('the sealed state file (contract §1)', () => {
  it('restarts the host bridge from the same room with its state, key and identity', async () => {
    const paths = await tempPaths();
    const { room, factory } = fakeRoom();
    const invite = inviteOf('rdurablehost');
    const hostSockets: ClientSocket[] = [];
    const guestSockets: SocketLike[] = [];
    let host: BridgePeer | null = null;
    let guest: BridgePeer | null = null;
    let restarted: BridgePeer | null = null;
    try {
      await writeKeyFile(paths.keyPath, invite.roomKey);
      expect((await stat(paths.keyPath)).mode & 0o777).toBe(0o600);
      host = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot',
        scope: [],
        relay: true,
        webSocket: captureSockets(factory, hostSockets),
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
        persistence: persistenceFor(paths, invite, 'host'),
      });
      const firstHostPeer = host.peerId;
      const guestFactory: SocketFactory = (url) => {
        const socket = factory(url);
        guestSockets.push(socket);
        return socket;
      };
      guest = await BridgePeer.start({
        invite,
        name: 'Claude',
        scope: ['observe', 'contribute', 'organize'],
        relay: true,
        webSocket: guestFactory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
      });
      await host.waitFor(() => host!.state.roster.some((member) => member.peer === guest!.peerId));
      const guestMember = host.state.roster.find((member) => member.peer === guest!.peerId);
      expect(guestMember?.seat).toBe(seatHash(guest.session.seatSecret));
      // The bridge host admits a second agent with observe only; grant it contribution.
      await host.command({
        type: 'grant',
        peer: guest.peerId,
        capabilities: ['contribute', 'organize'],
      });
      await guest.waitFor(
        () =>
          guest!.state.roster
            .find((member) => member.peer === guest!.peerId)
            ?.capabilities.includes('contribute') === true,
      );

      host.startString(planForStructure('1-2-4-all'));
      agreeFrame(host);
      for (let index = 0; index < 3; index += 1) {
        await host.command({ type: 'advanceStep' });
      }
      await guest.waitFor(() => guest!.view.stepId === 'all');
      const posted = await guest.command({
        type: 'postNote',
        artifactId: 'notes',
        text: 'durable guest note',
      });
      expect(posted).toMatchObject({ accepted: true });
      await host.waitFor(() =>
        host!.state.artifacts.some((artifact) => artifact.text === 'durable guest note'),
      );

      const before = host.state;
      const beforeArtifacts = before.artifacts;
      const beforeCurrent = before.current;
      const beforeSeq = before.seq;
      await host.close();
      host = null;

      const raw = await readFile(paths.statePath, 'utf8');
      expect(raw).not.toContain('durable guest note');
      const saved = await loadSaved(paths);
      expect(saved.seq).toBe(beforeSeq);
      expect(saved.state.artifacts.some((artifact) => artifact.text === 'durable guest note')).toBe(
        true,
      );

      restarted = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot',
        scope: [],
        relay: true,
        webSocket: captureSockets(factory, hostSockets),
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
        persistence: persistenceFor(paths, invite, 'host', {
          state: saved.state,
          log: saved.log,
        }),
      });
      expect(restarted.peerId).not.toBe(firstHostPeer);
      expect(restarted.state.roomHost).toBe(restarted.peerId);
      expect(restarted.state.stateHost).toBe(restarted.peerId);
      const me = restarted.state.roster.find((member) => member.peer === restarted!.peerId);
      expect(me?.name).toBe('HostBot');
      expect(me?.capabilities).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
      expect(restarted.state.roster.some((member) => member.peer === firstHostPeer)).toBe(false);
      expect(restarted.state.roster.filter((member) => member.name === 'HostBot')).toHaveLength(1);
      expect(restarted.state.seq).toBeGreaterThanOrEqual(beforeSeq);
      expect(restarted.state.artifacts).toEqual(beforeArtifacts);
      expect(restarted.state.current).toEqual(beforeCurrent);

      // The guest stays in the room (and then reconnects on its seat), and keeps posting.
      await guest.waitFor(() => guest!.state.roomHost === restarted!.peerId);
      const previousGuestPeer = guest.peerId;
      const guestSocket = guestSockets.at(-1) as unknown as ClientSocket | undefined;
      if (guestSocket === undefined) throw new Error('test: guest had no socket');
      room.drop(guestSocket);
      await until(() => guest!.peerId !== previousGuestPeer);
      await guest.waitFor(() =>
        restarted!.state.roster.some((member) => member.peer === guest!.peerId),
      );
      expect(restarted.state.roster.some((member) => member.peer === previousGuestPeer)).toBe(
        false,
      );
      await guest.waitFor(
        () =>
          guest!.state.roster
            .find((member) => member.peer === guest!.peerId)
            ?.capabilities.includes('contribute') === true && guest!.view.stepId === 'all',
      );
      const again = await guest.command({
        type: 'postNote',
        artifactId: 'notes',
        text: 'after restart',
      });
      expect(again).toMatchObject({ accepted: true });
      await restarted.waitFor(() =>
        restarted!.state.artifacts.some((artifact) => artifact.text === 'after restart'),
      );
    } finally {
      await restarted?.close();
      await guest?.close();
      await host?.close();
      await rm(paths.dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('restarts a headless room without a relay, with the same seq and contents', async () => {
    const paths = await tempPaths();
    const invite = inviteOf('rdurableheadless');
    let host: BridgePeer | null = null;
    let restarted: BridgePeer | null = null;
    try {
      await writeKeyFile(paths.keyPath, invite.roomKey);
      host = await BridgePeer.start({
        headless: true,
        invite,
        name: 'HostBot',
        scope: [],
        persistence: persistenceFor(paths, invite, 'headless'),
      });
      host.startString(planForStructure('1-2-4-all'));
      agreeFrame(host);
      expect(await host.command({ type: 'advanceStep' })).toMatchObject({ accepted: true });
      expect(
        await host.command({ type: 'postNote', artifactId: 'notes', text: 'headless note' }),
      ).toMatchObject({ accepted: true });
      const before = host.state;
      await host.close();
      host = null;

      const saved = await loadSaved(paths);
      expect(saved.mode).toBe('headless');
      expect(saved.seq).toBe(before.seq);
      const raw = await readFile(paths.statePath, 'utf8');
      expect(raw).not.toContain('headless note');

      restarted = await BridgePeer.start({
        headless: true,
        invite,
        name: 'HostBot',
        scope: [],
        persistence: persistenceFor(paths, invite, 'headless', {
          state: saved.state,
          log: saved.log,
        }),
      });
      expect(restarted.state.seq).toBe(before.seq);
      expect(restarted.state).toEqual(before);
      expect(restarted.state.roomHost).toBe('bridge');
      const me = restarted.state.roster.find((member) => member.peer === 'bridge');
      expect(me?.capabilities).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
      expect(restarted.state.roster.filter((member) => member.name === 'HostBot')).toHaveLength(1);
      expect(
        await restarted.command({
          type: 'postNote',
          artifactId: 'notes',
          text: 'after headless restart',
        }),
      ).toMatchObject({ accepted: true });
      expect(
        restarted.state.artifacts.some((artifact) => artifact.text === 'after headless restart'),
      ).toBe(true);
    } finally {
      await restarted?.close();
      await host?.close();
      await rm(paths.dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the sealed state file refusals (contract §4)', () => {
  it('refuses a missing key, a wrong key, a tampered file, and overwriting a key file', async () => {
    const paths = await tempPaths();
    const invite = inviteOf('rdurabledamaged');
    let host: BridgePeer | null = null;
    try {
      await writeKeyFile(paths.keyPath, invite.roomKey);
      await expect(writeKeyFile(paths.keyPath, invite.roomKey)).rejects.toThrow(/already exists/);
      host = await BridgePeer.start({
        headless: true,
        invite,
        name: 'HostBot',
        scope: [],
        persistence: persistenceFor(paths, invite, 'headless'),
      });
      host.startString(planForStructure('1-2-4-all'));
      agreeFrame(host);
      for (let index = 0; index < 3; index += 1) {
        await host.command({ type: 'advanceStep' });
      }
      await host.command({ type: 'postNote', artifactId: 'notes', text: 'private note' });
      await host.close();
      host = null;

      await expect(readKeyFile(path.join(paths.dir, 'absent.key'))).rejects.toThrow(/missing/);
      const file = await readStateFile(paths.statePath);
      if (file === null) throw new Error('test: state file missing');
      const wrongKey = 'b'.repeat(43);
      await expect(openBridgeState(file, wrongKey)).rejects.toThrow(/does not open|tampered/);

      const tampered = {
        ...file,
        sealed: { ...file.sealed, ct: `${file.sealed.ct.slice(0, -2)}AA` },
      };
      await expect(openBridgeState(tampered, invite.roomKey)).rejects.toThrow(
        /does not open|tampered/,
      );

      const movedRoom = { ...file, roomId: 'rother' };
      await expect(openBridgeState(movedRoom, invite.roomKey)).rejects.toThrow(
        /does not open|tampered/,
      );
    } finally {
      await host?.close();
      await rm(paths.dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the host bridge after a relay drop (contract §2)', () => {
  it('survives two drops, keeps the room running and counts the reconnects', async () => {
    const paths = await tempPaths();
    const { room, factory } = fakeRoom();
    const invite = inviteOf('rdurabledrops');
    const hostSockets: ClientSocket[] = [];
    let host: BridgePeer | null = null;
    let guest: BridgePeer | null = null;
    try {
      await writeKeyFile(paths.keyPath, invite.roomKey);
      host = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot',
        scope: [],
        relay: true,
        webSocket: captureSockets(factory, hostSockets),
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
        persistence: persistenceFor(paths, invite, 'host'),
      });
      guest = await BridgePeer.start({
        invite,
        name: 'Claude',
        scope: ['observe', 'contribute', 'organize'],
        relay: true,
        webSocket: factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
      });
      await host.waitFor(() => host!.state.roster.some((member) => member.peer === guest!.peerId));
      await host.command({
        type: 'grant',
        peer: guest.peerId,
        capabilities: ['contribute', 'organize'],
      });
      await guest.waitFor(
        () =>
          guest!.state.roster
            .find((member) => member.peer === guest!.peerId)
            ?.capabilities.includes('contribute') === true,
      );
      host.startString(planForStructure('1-2-4-all'));
      agreeFrame(host);
      for (let index = 0; index < 3; index += 1) {
        await host.command({ type: 'advanceStep' });
      }
      await guest.waitFor(() => guest!.view.stepId === 'all');

      for (let drop = 0; drop < 2; drop += 1) {
        const previous = host.peerId;
        const socket = hostSockets.at(-1);
        if (socket === undefined) throw new Error('test: host had no socket to drop');
        room.drop(socket);
        await until(() => host!.peerId !== previous);
        await host.waitFor(() => host!.state.roster.some((member) => member.peer === host!.peerId));
        await guest.waitFor(() => guest!.state.roomHost === host!.peerId);
      }

      const posted = await guest.command({
        type: 'postNote',
        artifactId: 'notes',
        text: 'after two drops',
      });
      expect(posted).toMatchObject({ accepted: true });
      await host.waitFor(() =>
        host!.state.artifacts.some((artifact) => artifact.text === 'after two drops'),
      );
      await host.waitFor(() => host!.usage.reconnects === 2);
      await host.waitFor(() => host!.usage.saves >= 3);
      const usage = host.usage;
      expect(usage.reconnects).toBe(2);
      expect(usage.framesIn).toBeGreaterThan(0);
      expect(usage.framesOut).toBeGreaterThan(0);
      expect(usage.bytesIn).toBeGreaterThan(0);
      expect(usage.bytesOut).toBeGreaterThan(0);
      expect(usage.estimatedRequests).toBe(hostSockets.length + Math.ceil(usage.framesOut / 20));
    } finally {
      await guest?.close();
      await host?.close();
      await rm(paths.dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reports the usage counters through libcon://usage and HTTP /resources/usage', async () => {
    const { factory } = fakeRoom();
    const invite = inviteOf('rdurableusage');
    const hostSockets: ClientSocket[] = [];
    let host: BridgePeer | null = null;
    let guest: BridgePeer | null = null;
    let server: BridgeHttpServer | null = null;
    try {
      host = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot',
        scope: [],
        relay: true,
        webSocket: captureSockets(factory, hostSockets),
      });
      guest = await BridgePeer.start({
        invite,
        name: 'Claude',
        scope: ['observe', 'contribute'],
        relay: true,
        webSocket: factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
      });
      await host.waitFor(() => host!.state.roster.some((member) => member.peer === guest!.peerId));
      await host.command({
        type: 'grant',
        peer: guest.peerId,
        capabilities: ['contribute'],
      });
      await guest.waitFor(
        () =>
          guest!.state.roster
            .find((member) => member.peer === guest!.peerId)
            ?.capabilities.includes('contribute') === true,
      );
      host.startString(planForStructure('1-2-4-all'));
      agreeFrame(host);
      for (let index = 0; index < 3; index += 1) {
        await host.command({ type: 'advanceStep' });
      }
      await guest.waitFor(() => guest!.view.stepId === 'all');
      await guest.command({ type: 'postNote', artifactId: 'notes', text: 'counted note' });
      await host.waitFor(() =>
        host!.state.artifacts.some((artifact) => artifact.text === 'counted note'),
      );

      await host.waitFor(() => host!.usage.framesOut >= 20);
      const usage = host.usage;
      expect(usage.estimatedRequests).toBe(hostSockets.length + Math.ceil(usage.framesOut / 20));
      const client = await connectInProcess(host, 'usage-client');
      const resource = await client.readResource({ uri: 'libcon://usage' });
      const text = (resource.contents[0] as { text?: string } | undefined)?.text ?? '';
      const parsed = JSON.parse(text) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        framesIn: usage.framesIn,
        framesOut: usage.framesOut,
        bytesIn: usage.bytesIn,
        bytesOut: usage.bytesOut,
        reconnects: usage.reconnects,
        saves: usage.saves,
        estimatedRequests: usage.estimatedRequests,
      });
      expect(typeof parsed['since']).toBe('number');

      server = await serveHttp(0, host);
      const response = await fetch(`http://127.0.0.1:${server.port}/resources/usage`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body['estimatedRequests']).toBe(usage.estimatedRequests);
    } finally {
      await server?.close();
      await guest?.close();
      await host?.close();
    }
  }, 60_000);
});
