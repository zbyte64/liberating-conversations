/**
 * The hub's half of the app channel: every body an admitted participant sends must reach
 * `onApp` exactly once, for as many bodies as the participant sends.
 *
 * The repeated-kill run first failed here — a *second* app body from an admitted participant
 * never arrived at the hub — so this file isolates that path with no engine, no migration and
 * no second participant: a hub that admits every knock, and one participant.
 */
import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

const ROOM_ID = 'room_fake_0000001';
const TOPIC = 'flow';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

interface Bench {
  readonly hub: Hub;
  readonly participant: Participant;
  /** Every app body the hub heard, in arrival order. */
  readonly heard: Array<{ from: string; topic: string; body: number }>;
  readonly drops: string[];
  close(): void;
}

async function bench(options: { admitAs?: (peerId: string) => void } = {}): Promise<Bench> {
  const room = fakeRoom();
  const roomKey = generateRoomKey();
  const webrtc = loopbackWebRtcHub();
  const heard: Bench['heard'] = [];
  const drops: string[] = [];
  const gate: { hub: Hub | null } = { hub: null };
  const hub = new Hub(
    {
      roomId: ROOM_ID,
      roomKey,
      relayUrl: `ws://127.0.0.1:0/room/${ROOM_ID}`,
      displayName: 'Host',
      webrtc,
      webSocket: room.factory,
    },
    {
      onApp: (from, topic, payload) => {
        heard.push({ from, topic, body: (payload as { n: number }).n });
      },
      onKnock: (knock) => void gate.hub?.admit(knock.peerId),
      onError: (code) => drops.push(`hub:${code}`),
    },
  );
  gate.hub = hub;
  await hub.connect();

  const admitted: { at: number | null } = { at: null };
  const participant = new Participant(
    {
      roomId: ROOM_ID,
      roomKey,
      relayUrl: `ws://127.0.0.1:0/room/${ROOM_ID}`,
      displayName: 'Ada',
      webrtc,
      webSocket: room.factory,
      p2pTimeoutMs: 2_000,
    },
    {
      onAdmitted: () => {
        admitted.at = Date.now();
        options.admitAs?.(participant.peerId as string);
      },
      onError: (code) => drops.push(`peer:${code}`),
    },
  );
  await participant.connect();
  await participant.knock();
  await waitFor(() => admitted.at !== null, 'the knock to be admitted');
  return {
    hub,
    participant,
    heard,
    drops,
    close: () => {
      participant.close();
      hub.close();
    },
  };
}

describe('hub app channel', () => {
  it('delivers one app body from an admitted participant', async () => {
    const b = await bench();
    try {
      await b.participant.app(TOPIC, { n: 1 });
      await waitFor(() => b.heard.length >= 1, 'the first body');
      expect(b.heard.map((entry) => entry.body)).toEqual([1]);
    } finally {
      b.close();
    }
  });

  it('delivers a second app body from the same participant', async () => {
    const b = await bench();
    try {
      await b.participant.app(TOPIC, { n: 1 });
      await waitFor(() => b.heard.length >= 1, 'the first body');
      await b.participant.app(TOPIC, { n: 2 });
      await waitFor(() => b.heard.length >= 2, 'the second body');
      expect(b.heard.map((entry) => entry.body)).toEqual([1, 2]);
    } finally {
      b.close();
    }
  });

  it('delivers five app bodies from the same participant, in order, exactly once each', async () => {
    const b = await bench();
    try {
      for (let n = 1; n <= 5; n += 1) await b.participant.app(TOPIC, { n });
      await waitFor(() => b.heard.length >= 5, 'five bodies');
      expect(b.heard.map((entry) => entry.body)).toEqual([1, 2, 3, 4, 5]);
      expect(b.drops).toEqual([]);
    } finally {
      b.close();
    }
  });

  it('delivers five app bodies when the host also sends app bodies between them', async () => {
    const b = await bench();
    try {
      for (let n = 1; n <= 5; n += 1) {
        await b.hub.app(TOPIC, { n: -n });
        await b.participant.app(TOPIC, { n });
        await sleep(2);
      }
      await waitFor(() => b.heard.length >= 5, 'five bodies');
      expect(b.heard.map((entry) => entry.body)).toEqual([1, 2, 3, 4, 5]);
    } finally {
      b.close();
    }
  });

  it('delivers app bodies when the hub sends the admit from a knock handler started by the knock', async () => {
    const b = await bench();
    try {
      await b.participant.app(TOPIC, { n: 1 });
      await b.participant.app(TOPIC, { n: 2 });
      await waitFor(() => b.heard.length >= 2, 'two bodies');
      expect(b.heard.map((entry) => entry.body)).toEqual([1, 2]);
    } finally {
      b.close();
    }
  });
});
